import NetInfo from '@react-native-community/netinfo';
import axios, {
  AxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
  type InternalAxiosRequestConfig,
} from 'axios';

import { env, useMocks } from '@/config/env';
import { deviceHeaders } from '@/services/device';
import { createLogger } from '@/services/logger';
import type { ApiEnvelope, RequestOptions } from '@/types/api';

import {
  ApiError,
  SESSION_ENDING,
  asApiError,
  networkError,
  toApiError,
} from './errors';
import type * as MockModule from './mock';
import { createRefreshProof, generateRefreshOperation, learnServerClock } from './refresh-proof';
import {
  clearTokens,
  flushPendingTokens,
  getTokensSync,
  hydrateTokens,
  isAccessTokenStale,
  persistRefreshOperation,
  setTokens,
} from './token-store';

/**
 * The mock backend is for development only. It is loaded through a require
 * behind a build-time constant (EXPO_PUBLIC_* values are inlined), so Metro
 * drops it — and all of its fake courses and URLs — from production bundles
 * instead of shipping it as dead code. `useMocks` is false in production
 * regardless (config/env.ts); this only removes the code itself.
 */
const mockRequest: typeof MockModule.mockRequest | null =
  process.env.EXPO_PUBLIC_ENV !== 'production'
    ? // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require('./mock') as typeof MockModule).mockRequest
    : null;

const log = createLogger('api');

// ---------------------------------------------------------------------------
// Session-death broadcast
// ---------------------------------------------------------------------------

type SessionListener = (error: ApiError) => void;
const sessionListeners = new Set<SessionListener>();

/**
 * Registered by the auth provider. Fires when the backend has definitively
 * ended the session (refresh rejected, account disabled, device revoked) so
 * the app can tear down state and route to login exactly once.
 */
export function onSessionEnded(fn: SessionListener) {
  sessionListeners.add(fn);
  return () => {
    sessionListeners.delete(fn);
  };
}

function broadcastSessionEnded(error: ApiError) {
  for (const fn of sessionListeners) {
    try {
      fn(error);
    } catch (e) {
      log.error('session listener threw', { e: String(e) });
    }
  }
}

// ---------------------------------------------------------------------------
// Axios instance
// ---------------------------------------------------------------------------

interface RetryableConfig extends InternalAxiosRequestConfig {
  _retryCount?: number;
  _didRefresh?: boolean;
  _opts?: RequestOptions;
}

export const http: AxiosInstance = axios.create({
  baseURL: env.apiUrl,
  timeout: env.apiTimeout,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
  // Never send cookies; auth is bearer-token only.
  withCredentials: false,
});

http.interceptors.request.use(async (config) => {
  const cfg = config as RetryableConfig;
  const opts = cfg._opts ?? {};

  if (!opts.anonymous) {
    // Proactive refresh: avoids a guaranteed 401 when we already know the
    // access token is past (or nearly past) its exp.
    if (
      (isAccessTokenStale() || getTokensSync()?.recoveryOperation) &&
      !cfg._didRefresh &&
      !opts.skipRefresh &&
      !isRefreshCoolingDown()
    ) {
      await refreshTokens().catch(() => undefined);
    }
    const tokens = getTokensSync();
    if (tokens) {
      cfg.headers.set('Authorization', `Bearer ${tokens.accessToken}`);
    }
  }

  const dh = await readDeviceHeaders();
  for (const [k, v] of Object.entries(dh)) cfg.headers.set(k, v);

  cfg.headers.set('Accept-Language', currentLanguageHeader());
  cfg.headers.set('X-Client', 'mobile');
  cfg.headers.set('X-Request-Id', requestId());

  return cfg;
});

// ---------------------------------------------------------------------------
// Token refresh — single-flight with a waiter queue
// ---------------------------------------------------------------------------

let refreshPromise: Promise<void> | null = null;

/**
 * How long to stop trying after a refresh fails for a reason that is not the
 * token's fault (5xx, 429, a timeout).
 *
 * Without this the proactive refresh below is a feedback loop, and it is the
 * one that turned a Redis quota breach into an outage. `isAccessTokenStale()`
 * stays true until a refresh *succeeds*, so when `/auth/refresh` started
 * answering 500 — because Upstash had run out of requests — every single API
 * call from every open app began attempting its own refresh first. Each of
 * those is another request to the very endpoint that was failing, and another
 * rate-limit increment against the Redis that had no budget left.
 *
 * A definitive answer (400/401/403) still clears the session immediately; this
 * only applies to failures that say nothing about the token.
 */
const REFRESH_COOLDOWN_MS = 30_000;
/** While offline, an attempt never leaves the phone, so there is no one to spare. */
const OFFLINE_COOLDOWN_MS = 3_000;
let refreshBlockedUntil = 0;

/**
 * A refresh with no answer may still have reached the server, which has then
 * used up the token. It forgives a repeat for 30 s after that; later, the same
 * token counts as stolen and the session ends. So a lost answer is asked for
 * once more straight away. Waiting out the cooldown always came too late, and
 * signed students out on weak connections.
 *
 * Both timeouts and the pause must fit into those 30 s.
 */
const REFRESH_RETRY_DELAY_MS = 2_000;
const REFRESH_RETRY_TIMEOUT_MS = 8_000;

const gotNoAnswer = (e: unknown) => !(e instanceof AxiosError) || !e.response;

/**
 * No reply, or a gateway's reply in place of the API's. Either way the API may
 * have used up the token. 500, 503 and 429 are not here: those are a server
 * asking to be left alone, which the cooldown does.
 */
const mayHaveRotated = (e: unknown) =>
  gotNoAnswer(e) || [502, 504].includes((e as AxiosError).response?.status ?? 0);

async function isOffline(): Promise<boolean> {
  const state = await NetInfo.fetch().catch(() => null);
  return state?.isConnected === false || state?.isInternetReachable === false;
}

/** True while a recent refresh failure means another attempt is pointless. */
export function isRefreshCoolingDown(now = Date.now()): boolean {
  // A clock set back meanwhile must not stretch the wait to hours.
  return now < refreshBlockedUntil && refreshBlockedUntil - now <= REFRESH_COOLDOWN_MS;
}

/** Test seam, and used on sign-in so a fresh session starts unencumbered. */
export function resetRefreshCooldown(): void {
  refreshBlockedUntil = 0;
}

function refreshStorageError(operation: 'read' | 'write' = 'write'): ApiError {
  log.warn('Refresh could not access session storage', { operation });
  return new ApiError({
    code: 'STORAGE_UNAVAILABLE',
    status: 0,
    message: 'Could not access session storage',
  });
}

/** An unreadable device identity is a storage fault, not a reason to sign out. */
function readDeviceHeaders(): Promise<Record<string, string>> {
  return deviceHeaders().catch(() => {
    throw refreshStorageError('read');
  });
}

function supersededRefresh(): ApiError {
  return new ApiError({ code: 'UNKNOWN', status: 0, message: 'Session changed during refresh' });
}

async function refreshTokens(): Promise<void> {
  if (refreshPromise) return refreshPromise;

  if (isRefreshCoolingDown()) {
    throw new ApiError({
      code: 'NETWORK_TIMEOUT',
      status: 0,
      message: 'A token refresh failed moments ago; not retrying yet.',
    });
  }

  refreshPromise = (async () => {
    try {
      if ((await flushPendingTokens()) && !isAccessTokenStale()) return;
    } catch {
      throw refreshStorageError();
    }

    let tokens = getTokensSync();
    if (!tokens) {
      try {
        tokens = await hydrateTokens();
      } catch {
        throw refreshStorageError('read');
      }
    }
    if (!tokens?.refreshToken) {
      throw new ApiError({
        code: 'SESSION_EXPIRED',
        status: 401,
        message: 'No refresh token available',
      });
    }

    if (tokens.recoverySeed && !tokens.recoveryOperation) {
      let prepared;
      try {
        prepared = await persistRefreshOperation(tokens, await generateRefreshOperation());
      } catch {
        throw refreshStorageError();
      }
      if (!prepared) throw supersededRefresh();
      tokens = prepared;
    }

    const active = tokens;

    try {
      const dh = await readDeviceHeaders();
      const send = async (timeout: number) => {
        const proof = active.recoverySeed && active.recoveryOperation
          ? await createRefreshProof(active.recoverySeed, active.refreshToken, active.recoveryOperation)
          : undefined;
        if (getTokensSync() !== active) throw supersededRefresh();
        return axios.post<
          ApiEnvelope<{ accessToken: string; refreshToken: string; expiresIn: number }>
        >(
          '/auth/refresh',
          { refreshToken: active.refreshToken },
          { baseURL: env.apiUrl, timeout, headers: { ...dh, ...(proof ? { 'X-Refresh-Recovery-Proof': proof } : {}) } }
        );
      };
      // The server knows the proof is ours but cannot take it: the phone's
      // clock is wrong, or the network stack delivered the same request twice.
      // Sign the same operation once more, by the server's clock.
      const ask = async (timeout: number) => {
        const sentAt = Date.now();
        try {
          return await send(timeout);
        } catch (e) {
          const refusal = e instanceof AxiosError ? e.response : undefined;
          const body = refusal?.data as { code?: unknown; timestamp?: unknown } | null | undefined;
          if (!active.recoverySeed || body?.code !== 'REFRESH_PROOF_RETRY') throw e;
          learnServerClock(body.timestamp, sentAt, Date.now());
          log.info('Signing the refresh again with server time');
          return send(timeout);
        }
      };
      const res = await ask(env.apiTimeout).catch(async (e: unknown) => {
        if (!mayHaveRotated(e) || (await isOffline())) throw e;
        await new Promise((resolve) => setTimeout(resolve, REFRESH_RETRY_DELAY_MS));
        if (getTokensSync() !== active) throw supersededRefresh();
        log.info('Retrying refresh after no response');
        return ask(REFRESH_RETRY_TIMEOUT_MS);
      });

      if (getTokensSync() !== active) throw supersededRefresh();
      // A captive portal answers 200 with its own page. Saving that would
      // destroy the pair, and the pending operation, that can still recover.
      const issued = (res.data as typeof res.data | undefined)?.data;
      if (!issued?.accessToken || !issued.refreshToken) throw new Error('Not a token reply');
      try {
        await setTokens({ ...issued, recoverySeed: active.recoverySeed });
      } catch {
        throw refreshStorageError();
      }
      refreshBlockedUntil = 0;
      log.info('token refreshed');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'STORAGE_UNAVAILABLE') throw e;
      if (getTokensSync() !== active) throw supersededRefresh();
      // Only a definitive answer from the auth server ends the session. A
      // transport failure (offline, DNS, timeout) or a transient server error
      // says nothing about the refresh token: treating it as "session
      // expired" signed students out every time they opened the app offline
      // with a stale access token.
      if (!(e instanceof AxiosError) || !e.response) {
        const offline = await isOffline();
        const timedOut =
          e instanceof AxiosError && (e.code === 'ECONNABORTED' || e.code === 'ETIMEDOUT');
        // Says nothing about the token, so back off rather than asking again
        // on the very next request.
        if (timedOut) log.warn('Refresh request timed out');
        refreshBlockedUntil = Date.now() + (offline ? OFFLINE_COOLDOWN_MS : REFRESH_COOLDOWN_MS);
        throw networkError(offline ? 'offline' : timedOut ? 'timeout' : 'unreachable');
      }

      const err = toApiError(e.response.status, e.response.data);
      // A proxy or firewall page has a status but none of our error codes, and
      // knows nothing about the session.
      const fromApi = typeof (e.response.data as { code?: unknown } | null)?.code === 'string';
      const definitive = fromApi && (
        e.response.status === 400 ||
        e.response.status === 401 ||
        e.response.status === 403 ||
        SESSION_ENDING.has(err.code));
      if (!definitive) {
        // A 5xx or a 429 from the auth server. The refresh token is probably
        // still good; the server is simply unable to answer right now.
        refreshBlockedUntil = Date.now() + REFRESH_COOLDOWN_MS;
        throw err;
      }

      await clearTokens();
      broadcastSessionEnded(
        SESSION_ENDING.has(err.code)
          ? err
          : new ApiError({
              code: 'SESSION_EXPIRED',
              status: 401,
              message: err.message,
            })
      );
      throw err;
    }
  })();

  try {
    await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

// ---------------------------------------------------------------------------
// Response interceptor: normalization, refresh-on-401, retry with backoff
// ---------------------------------------------------------------------------

const MAX_RETRIES = 2;
const MAX_RETRY_AFTER_MS = 10_000;
/*
 * 429 is deliberately absent.
 *
 * It is the one status that means "you are already asking too often", and
 * retrying it twice with backoff turns one refused request into three. During
 * the Redis quota incident the API answered 429 and 500 to everything, and
 * this set quietly tripled the load that was causing it. A 429 is now surfaced
 * to the caller, which is what lets React Query's own policy decide — and it
 * does not retry 4xx.
 */
const RETRY_STATUS = new Set([408, 425, 500, 502, 503, 504]);
const IDEMPOTENT = new Set(['get', 'head', 'options']);

http.interceptors.response.use(
  (res) => res,
  async (error: unknown) => {
    if (!(error instanceof AxiosError)) throw asApiError(error);

    const cfg = error.config as RetryableConfig | undefined;
    const opts = cfg?._opts ?? {};

    // ---- transport failures -------------------------------------------
    if (!error.response) {
      // A caller-initiated cancel (unmount, query cancellation) is not a
      // network fault and must not be retried or reported as one.
      if (axios.isCancel(error) || error.code === 'ERR_CANCELED') throw error;

      const timedOut = error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT';
      const state = await NetInfo.fetch().catch(() => null);
      const offline =
        state?.isConnected === false || state?.isInternetReachable === false;

      const apiErr = networkError(offline ? 'offline' : timedOut ? 'timeout' : 'unreachable');

      if (cfg && shouldRetry(cfg, opts) && !offline) {
        return retry(cfg, opts);
      }
      throw apiErr;
    }

    const status = error.response.status;
    const apiErr = toApiError(status, error.response.data);

    // ---- 401: try exactly one silent refresh, then replay --------------
    const responseCode = (error.response.data as { code?: unknown } | null)?.code;
    const authTokenRejected =
      status === 401 && (responseCode === 'SESSION_EXPIRED' || responseCode === 'UNAUTHORIZED');
    if (authTokenRejected && cfg && !opts.anonymous && !opts.skipRefresh && !cfg._didRefresh) {
      cfg._didRefresh = true;
      try {
        await refreshTokens();
      } catch (refreshError) {
        // The refresh failed without ending the session (offline, timeout,
        // 5xx, 429 — tokens are still held): report that problem, not an
        // expired session.
        if (
          refreshError instanceof ApiError &&
          (refreshError.code === 'STORAGE_UNAVAILABLE' || getTokensSync())
        ) {
          throw refreshError;
        }
        throw new ApiError({
          code: 'SESSION_EXPIRED',
          status: 401,
          message: 'Session expired',
        });
      }
      // Replayed outside the try: an error from the retried request itself
      // (403, 404, 5xx…) is that request's real answer and must not be
      // relabelled as an expired session.
      return http.request(cfg);
    }

    if (SESSION_ENDING.has(apiErr.code)) {
      await clearTokens();
      broadcastSessionEnded(apiErr);
      throw apiErr;
    }

    // ---- transient server errors --------------------------------------
    if (cfg && RETRY_STATUS.has(status) && shouldRetry(cfg, opts)) {
      // Honour Retry-After, but never park a request (and the spinner in
      // front of it) for longer than the backoff ceiling; past that the
      // error is shown and the student can retry.
      const retryAfter = Number(error.response.headers?.['retry-after']);
      if (Number.isFinite(retryAfter) && retryAfter * 1000 > MAX_RETRY_AFTER_MS) {
        throw apiErr;
      }
      return retry(cfg, opts, Number.isFinite(retryAfter) ? retryAfter * 1000 : undefined);
    }

    throw apiErr;
  }
);

function shouldRetry(cfg: RetryableConfig, opts: RequestOptions): boolean {
  const max = opts.retries ?? MAX_RETRIES;
  const count = cfg._retryCount ?? 0;
  const method = (cfg.method ?? 'get').toLowerCase();
  // Only retry methods that are safe to repeat. POST/PUT/PATCH/DELETE are
  // retried only when the caller opts in explicitly via `retries`.
  const safe = IDEMPOTENT.has(method) || opts.retries !== undefined;
  return safe && count < max;
}

async function retry(cfg: RetryableConfig, opts: RequestOptions, delayMs?: number) {
  cfg._retryCount = (cfg._retryCount ?? 0) + 1;
  const base = delayMs ?? Math.min(400 * 2 ** (cfg._retryCount - 1), 4000);
  const jitter = Math.random() * 250;
  log.debug('retrying request', { url: cfg.url, attempt: cfg._retryCount });
  await sleep(base + jitter);
  return http.request(cfg);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Public request helper
// ---------------------------------------------------------------------------

let languageHeader = 'en';
export function setApiLanguage(lang: string) {
  languageHeader = lang;
}
function currentLanguageHeader() {
  return languageHeader;
}

let reqCounter = 0;
function requestId() {
  reqCounter += 1;
  return `${Date.now().toString(36)}-${reqCounter.toString(36)}`;
}

/**
 * The single entry point every feature service uses.
 *
 * Responsibilities:
 *  - routes to the mock backend when EXPO_PUBLIC_USE_MOCKS is on (non-prod only)
 *  - unwraps the `{ data }` envelope
 *  - guarantees the thrown value is always an ApiError
 */
export async function request<T>(
  config: AxiosRequestConfig & { url: string },
  options: RequestOptions = {}
): Promise<T> {
  if (useMocks && mockRequest) {
    return mockRequest<T>(config, options);
  }

  try {
    const res = await http.request<ApiEnvelope<T>>({
      ...config,
      timeout: options.timeoutMs ?? env.apiTimeout,
      signal: options.signal,
      headers: { ...(config.headers ?? {}), ...(options.headers ?? {}) },
      // carry per-call options through the interceptors
      ...({ _opts: options } as object),
    });

    // Tolerate both `{ data: T }` and bare `T` responses.
    const body = res.data as ApiEnvelope<T> | T;
    return body && typeof body === 'object' && 'data' in (body as object)
      ? (body as ApiEnvelope<T>).data
      : (body as T);
  } catch (e) {
    throw asApiError(e);
  }
}

export const api = {
  get: <T>(url: string, params?: object, options?: RequestOptions) =>
    request<T>({ method: 'get', url, params }, options),
  post: <T>(url: string, data?: unknown, options?: RequestOptions) =>
    request<T>({ method: 'post', url, data }, options),
  put: <T>(url: string, data?: unknown, options?: RequestOptions) =>
    request<T>({ method: 'put', url, data }, options),
  patch: <T>(url: string, data?: unknown, options?: RequestOptions) =>
    request<T>({ method: 'patch', url, data }, options),
  delete: <T>(url: string, options?: RequestOptions) =>
    request<T>({ method: 'delete', url }, options),
};

export { refreshTokens };
