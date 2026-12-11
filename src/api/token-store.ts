import {
  SecureKeys,
  secureClearSession,
  secureDelete,
  secureGet,
  secureSet,
} from '@/services/secure-storage';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms when the access token expires (from the server's expiresIn). */
  accessExpiresAt: number;
  recoverySeed?: string;
  recoveryOperation?: string;
}

const TOKEN_PAIR_VERSION = 1;
const PROOF_BOUND_TOKEN_PAIR_VERSION = 2;

function serializePair(pair: TokenPair): string {
  return JSON.stringify({ version: pair.recoverySeed ? PROOF_BOUND_TOKEN_PAIR_VERSION : TOKEN_PAIR_VERSION, ...pair });
}

/**
 * In-memory cache in front of the Keychain so the request interceptor does
 * not await secure storage on every call. The Keychain remains the source of
 * truth across cold starts.
 */
let memory: TokenPair | null = null;
let hydrated = false;
let pendingPersistence: TokenPair | null = null;
let writes: Promise<void> = Promise.resolve();

function queueWrite(write: () => Promise<void>): Promise<void> {
  const result = writes.then(write);
  writes = result.catch(() => undefined);
  return result;
}

async function deleteLegacyTokens(): Promise<void> {
  await Promise.all([
    secureDelete(SecureKeys.accessToken),
    secureDelete(SecureKeys.refreshToken),
  ]);
}

export async function hydrateTokens(): Promise<TokenPair | null> {
  if (hydrated) return memory;

  // Only an absent value permits reading the old keys. An unreadable value
  // may hold a newer refresh token that would make the old one unsafe to use.
  const serialized = await secureGet(SecureKeys.tokenPair, { throwOnError: true });
  if (hydrated) return memory;
  if (serialized !== null) {
    try {
      const pair = JSON.parse(serialized) as (Partial<TokenPair> & { version?: unknown }) | null;
      const bound = pair?.version === PROOF_BOUND_TOKEN_PAIR_VERSION &&
        typeof pair.recoverySeed === 'string' && /^[0-9a-f]{64}$/.test(pair.recoverySeed) &&
        (pair.recoveryOperation === undefined ||
          (typeof pair.recoveryOperation === 'string' && /^[0-9a-f]{32}$/.test(pair.recoveryOperation)));
      if (
        (pair?.version === undefined || pair.version === TOKEN_PAIR_VERSION || bound) &&
        typeof pair?.accessToken === 'string' && pair.accessToken &&
        typeof pair.refreshToken === 'string' && pair.refreshToken
      ) {
        memory = {
          accessToken: pair.accessToken,
          refreshToken: pair.refreshToken,
          accessExpiresAt: typeof pair.accessExpiresAt === 'number' && Number.isFinite(pair.accessExpiresAt)
            ? pair.accessExpiresAt
            : readExp(pair.accessToken),
          ...(bound ? { recoverySeed: pair.recoverySeed, recoveryOperation: pair.recoveryOperation } : {}),
        };
      }
    } catch {
      // A corrupt canonical value must not resurrect an older legacy pair.
    }
    hydrated = true;
    if (memory) {
      // A crash after the atomic write can interrupt cleanup. The committed
      // pair is authoritative, so finish removing the old keys on startup.
      await queueWrite(deleteLegacyTokens);
    }
    return memory;
  }

  const [accessToken, refreshToken] = await Promise.all([
    secureGet(SecureKeys.accessToken, { throwOnError: true }),
    secureGet(SecureKeys.refreshToken, { throwOnError: true }),
  ]);
  if (hydrated) return memory;

  hydrated = true;
  if (accessToken && refreshToken) {
    memory = { accessToken, refreshToken, accessExpiresAt: readExp(accessToken) };
  }
  return memory;
}

export function getTokensSync(): TokenPair | null {
  return memory;
}

export async function flushPendingTokens(): Promise<boolean> {
  const pair = pendingPersistence;
  if (!pair) return false;
  await queueWrite(async () => {
    if (pendingPersistence !== pair) return;
    await secureSet(SecureKeys.tokenPair, serializePair(pair));
    if (pendingPersistence === pair) pendingPersistence = null;
    await deleteLegacyTokens();
  });
  return memory === pair;
}

export async function persistRefreshOperation(pair: TokenPair, operation: string): Promise<TokenPair | null> {
  const withOperation = { ...pair, recoveryOperation: operation };
  await queueWrite(async () => {
    if (memory !== pair) return;
    await secureSet(SecureKeys.tokenPair, serializePair(withOperation));
    if (memory === pair) memory = withOperation;
  });
  return memory === withOperation ? withOperation : null;
}

export async function setTokens(pair: {
  accessToken: string;
  refreshToken: string;
  expiresIn?: number;
  recoverySeed?: string;
}): Promise<void> {
  const accessExpiresAt = pair.expiresIn
    ? Date.now() + pair.expiresIn * 1000
    : readExp(pair.accessToken);

  memory = {
    accessToken: pair.accessToken, refreshToken: pair.refreshToken, accessExpiresAt,
    ...(pair.recoverySeed ? { recoverySeed: pair.recoverySeed } : {}),
  };
  hydrated = true;
  pendingPersistence = memory;
  await flushPendingTokens();
}

export async function clearTokens(): Promise<void> {
  memory = null;
  hydrated = true;
  pendingPersistence = null;
  await queueWrite(secureClearSession);
}

/** True when the access token is expired or within the refresh skew window. */
export function isAccessTokenStale(skewMs = 30_000): boolean {
  if (!memory) return false;
  if (!memory.accessExpiresAt) return false;
  return Date.now() >= memory.accessExpiresAt - skewMs;
}

/**
 * Best-effort JWT `exp` reader. Never trusted for authorization — only used
 * to decide when to proactively refresh and avoid a guaranteed 401 round trip.
 */
function readExp(jwt: string): number {
  try {
    const part = jwt.split('.')[1];
    if (!part) return 0;
    const payload = JSON.parse(decodeBase64Url(part)) as { exp?: number };
    return payload.exp ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Hermes-safe base64url decoder (does not rely on a global `atob`). */
function decodeBase64Url(input: string): string {
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/');
  let bits = 0;
  let acc = 0;
  let out = '';

  for (const ch of b64) {
    if (ch === '=') break;
    const idx = B64.indexOf(ch);
    if (idx === -1) continue;
    acc = (acc << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((acc >> bits) & 0xff);
    }
  }

  // JWT payloads are UTF-8; decodeURIComponent(escape(...)) is the standard
  // trick to widen the latin1 byte string back into UTF-8 text.
  try {
    return decodeURIComponent(
      out
        .split('')
        .map((c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0'))
        .join('')
    );
  } catch {
    return out;
  }
}
