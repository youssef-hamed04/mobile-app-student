import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { AppState } from 'react-native';

import { onSessionEnded, refreshTokens, resetRefreshCooldown } from '@/api/client';
import { ApiError } from '@/api/errors';
import { resetQueryCache } from '@/api/query-client';
import { qk } from '@/api/query-keys';
import {
  clearTokens,
  flushPendingTokens,
  getTokensSync,
  hydrateTokens,
  setTokens,
} from '@/api/token-store';
import { i18n } from '@/i18n';
import { clearUserScope } from '@/services/kv';
import { createLogger } from '@/services/logger';
import { unregisterPushToken } from '@/services/notifications';
import {
  SecureKeys,
  secureGet,
  secureSet,
} from '@/services/secure-storage';
import { toast } from '@/store/ui-store';
import type { User } from '@/types/domain';
import { safeJson } from '@/utils/guards';

import {
  authApi,
  type LoginPayload,
  type RegisterPayload,
} from './api';

const log = createLogger('auth');

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  bootstrapError: ApiError | null;
  retryBootstrap: () => void;
  /** The saved session could not be read twice in a row; `startOver` drops it. */
  canStartOver: boolean;
  startOver: () => void;
  /** Set when the session ended involuntarily, so login can explain why. */
  lastSessionError: ApiError | null;
  login: (payload: LoginPayload) => Promise<User>;
  register: (payload: RegisterPayload) => Promise<User>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  clearSessionError: () => void;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

/**
 * Session owner.
 *
 * Responsibilities kept deliberately narrow: it holds *who is signed in*, and
 * it is the single place that can tear a session down. Everything else about
 * the user (profile edits, devices, preferences) is server state and lives in
 * TanStack Query.
 *
 * Cold-start behaviour: a cached user snapshot is restored from the Keychain
 * so the app can render the authenticated shell immediately, then `/auth/me`
 * revalidates in the background. If revalidation returns 401 the interceptor
 * has already fired `onSessionEnded` and we drop to the login screen.
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = React.useState<AuthStatus>('loading');
  const [user, setUser] = React.useState<User | null>(null);
  const [lastSessionError, setLastSessionError] = React.useState<ApiError | null>(null);
  const [bootstrapError, setBootstrapError] = React.useState<ApiError | null>(null);
  const [bootstrapAttempt, setBootstrapAttempt] = React.useState(0);
  const retryBootstrap = React.useCallback(() => {
    setBootstrapError(null);
    setBootstrapAttempt((attempt) => attempt + 1);
  }, []);

  const startOver = React.useCallback(() => {
    void clearTokens().catch(() => undefined).then(() => {
      setBootstrapError(null);
      setStatus('unauthenticated');
    });
  }, []);
  const canStartOver = bootstrapError?.code === 'STORAGE_UNAVAILABLE' && bootstrapAttempt > 0;

  const persistUser = React.useCallback(async (next: User | null) => {
    setUser(next);
    if (next) {
      await secureSet(SecureKeys.userSnapshot, JSON.stringify(next));
    }
  }, []);

  // ---- teardown ---------------------------------------------------------

  // True while a sign-out is in progress, so a 401 raised *by* the teardown
  // (or by queries still in flight) cannot start a second teardown and show
  // a "session expired" toast after a voluntary logout.
  const tearingDown = React.useRef(false);

  const teardown = React.useCallback(
    async (error?: ApiError) => {
      if (tearingDown.current) return;
      tearingDown.current = true;

      try {
        setStatus('unauthenticated');
        setUser(null);
        setLastSessionError(error ?? null);

        // Unregister the push token FIRST, while the access token is still
        // present. Running it in parallel with clearTokens() sent the DELETE
        // without credentials, so the backend kept delivering this student's
        // notifications to the device after sign-out.
        await unregisterPushToken().catch(() => undefined);

        await Promise.allSettled([clearTokens(), resetQueryCache()]);
        clearUserScope();
        queryClient.removeQueries();
      } finally {
        tearingDown.current = false;
      }
    },
    [queryClient]
  );

  // The interceptor fires this when a refresh is rejected or the account is
  // disabled — from anywhere in the app, including background refetches.
  React.useEffect(
    () =>
      onSessionEnded((error) => {
        if (tearingDown.current) return;
        log.warn('session ended by server', { code: error.code });
        void teardown(error);
        toast.error(
          i18n.t(error.i18nKey, { defaultValue: i18n.t('errors.SESSION_EXPIRED') })
        );
      }),
    [teardown]
  );

  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void flushPendingTokens().catch(() => log.warn('Could not save session on foreground'));
        if (getTokensSync()?.recoveryOperation) void refreshTokens().catch(() => undefined);
        if (status === 'loading' && bootstrapError) retryBootstrap();
      }
    });
    return () => subscription.remove();
  }, [bootstrapError, retryBootstrap, status]);

  // ---- bootstrap --------------------------------------------------------

  React.useEffect(() => {
    let cancelled = false;

    void (async () => {
      let tokens;
      try {
        tokens = await hydrateTokens();
      } catch {
        if (!cancelled) {
          setBootstrapError(new ApiError({
            code: 'STORAGE_UNAVAILABLE',
            status: 0,
            message: 'Session storage is temporarily unavailable',
          }));
        }
        return;
      }

      if (!tokens) {
        if (!cancelled) setStatus('unauthenticated');
        return;
      }

      // Optimistic restore from the encrypted snapshot.
      const snapshot = safeJson<User | null>(
        await secureGet(SecureKeys.userSnapshot),
        null
      );
      if (snapshot && !cancelled) {
        setUser(snapshot);
        setStatus('authenticated');
      }

      try {
        const fresh = await authApi.me();
        if (cancelled) return;
        await persistUser(fresh);
        setStatus('authenticated');
      } catch (e) {
        if (cancelled) return;
        // A 401 has already triggered onSessionEnded. Any other failure
        // (offline, 5xx) must NOT sign the student out — keep the snapshot.
        if (e instanceof ApiError && e.status === 401) return;
        log.warn('me() failed on bootstrap, keeping cached session', {
          e: String(e),
        });
        if (snapshot) {
          setStatus('authenticated');
        } else if (e instanceof ApiError && (e.retryable || e.status >= 500)) {
          setBootstrapError(e);
        } else {
          setStatus('unauthenticated');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bootstrapAttempt, persistUser]);

  // ---- actions ----------------------------------------------------------

  const login = React.useCallback(
    async (payload: LoginPayload) => {
      const res = await authApi.login(payload);
      // A successful sign-in clears any refresh back-off left over from a
      // previous session that died while the server was unwell.
      resetRefreshCooldown();
      await setTokens(res);
      await persistUser(res.user);
      setLastSessionError(null);
      setStatus('authenticated');
      await queryClient.invalidateQueries();
      return res.user;
    },
    [persistUser, queryClient]
  );

  const register = React.useCallback(
    async (payload: RegisterPayload) => {
      const res = await authApi.register(payload);
      // A successful sign-in clears any refresh back-off left over from a
      // previous session that died while the server was unwell.
      resetRefreshCooldown();
      await setTokens(res);
      await persistUser(res.user);
      setLastSessionError(null);
      setStatus('authenticated');
      return res.user;
    },
    [persistUser]
  );

  const logout = React.useCallback(async () => {
    // Order matters: the push token is removed while the session is still
    // valid, then the server revokes the refresh token and the streaming
    // concurrency slot. Neither may block local teardown.
    tearingDown.current = true;
    try {
      await unregisterPushToken().catch(() => undefined);
      await authApi.logout().catch(() => undefined);
    } finally {
      tearingDown.current = false;
    }
    await teardown();
  }, [teardown]);

  const refreshUser = React.useCallback(async () => {
    const fresh = await authApi.me();
    await persistUser(fresh);
    queryClient.setQueryData(qk.auth.me(), fresh);
  }, [persistUser, queryClient]);

  const value = React.useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      bootstrapError,
      retryBootstrap,
      canStartOver,
      startOver,
      lastSessionError,
      login,
      register,
      logout,
      refreshUser,
      clearSessionError: () => setLastSessionError(null),
    }),
    [status, user, bootstrapError, retryBootstrap, canStartOver, startOver, lastSessionError, login, register, logout, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Convenience for screens that require a signed-in user. */
export function useCurrentUser(): User {
  const { user } = useAuth();
  if (!user) throw new Error('useCurrentUser called outside an authenticated route');
  return user;
}
