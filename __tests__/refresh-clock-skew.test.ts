import { createHash, createPublicKey, verify } from 'node:crypto';
import type * as NodeCrypto from 'node:crypto';

import NetInfo from '@react-native-community/netinfo';
import axios, { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';

import {
  isRefreshCoolingDown,
  onSessionEnded,
  refreshTokens,
  resetRefreshCooldown,
} from '@/api/client';
import { createRefreshKey, resetServerClock } from '@/api/refresh-proof';
import { clearTokens, getTokensSync, setTokens } from '@/api/token-store';

jest.mock('expo-crypto', () => {
  const crypto = jest.requireActual<typeof NodeCrypto>('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: async (_algorithm: string, value: string) =>
      crypto.createHash('sha256').update(value).digest('hex'),
    getRandomBytesAsync: async (length: number) => Uint8Array.from(crypto.randomBytes(length)),
  };
});

/**
 * A stand-in for the backend's rules (student-backend refresh-recovery.ts):
 * 30 s window, each nonce once, one successor per operation. The real ones are
 * covered against PostgreSQL in that repository.
 */
function fakeServer(publicKey: string, skewMs: number) {
  const key = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKey, 'hex').toString('base64url') },
    format: 'jwk',
  });
  const nonces = new Set<string>();
  const spent = new Map<string, { operation: string; successor: string }>();
  let issued = 1;
  let drop = 0;
  const server = {
    skewMs,
    proofs: [] as string[],
    /** The next `count` answers are lost after the server has acted. */
    loseReplies: (count: number) => (drop = count),
    successors: () => issued - 1,
    now: () => Date.now() + server.skewMs,
  };
  const post = async (_url: string, body: unknown, options?: { headers?: unknown }) => {
    const token = (body as { refreshToken: string }).refreshToken;
    const proof = (options?.headers as Record<string, string>)['X-Refresh-Recovery-Proof'] ?? '';
    server.proofs.push(proof);
    const [operation = '', nonce = '', at = '', signature = ''] = proof.split('.');
    const hash = createHash('sha256').update(token).digest('hex');
    const message = ['student-center:refresh:v1', hash, operation, nonce, at].join('\n');
    const refuse = (status: number, code: string) => {
      const config = { headers: new AxiosHeaders() };
      return new AxiosError('refused', 'ERR', config, null, {
        status,
        data: { success: false, code, timestamp: new Date(server.now()).toISOString() },
        statusText: '',
        headers: {},
        config,
      } as AxiosResponse);
    };
    if (!verify(null, Buffer.from(message), key, Buffer.from(signature, 'hex'))) {
      throw refuse(401, 'SESSION_EXPIRED');
    }
    if (Math.abs(Math.floor(server.now() / 1000) - Number(at)) > 30 || nonces.has(nonce)) {
      throw refuse(409, 'REFRESH_PROOF_RETRY');
    }
    nonces.add(nonce);
    const earlier = spent.get(token);
    if (earlier && earlier.operation !== operation) throw refuse(401, 'SESSION_EXPIRED');
    const successor = earlier?.successor ?? `r${(issued += 1)}`;
    spent.set(token, { operation, successor });
    if (drop > 0) {
      drop -= 1;
      throw new AxiosError('timeout', 'ECONNABORTED');
    }
    return { data: { success: true, data: { accessToken: 'a', refreshToken: successor, expiresIn: 900 } } };
  };
  return { server, post };
}

const HOUR = 3_600_000;

describe('a phone whose clock disagrees with the server', () => {
  let ended: jest.Mock;
  let off: () => void;

  async function signedIn(skewMs: number) {
    const { seed, publicKey } = await createRefreshKey();
    await setTokens({ accessToken: 'a', refreshToken: 'r1', expiresIn: 900, recoverySeed: seed });
    const { server, post } = fakeServer(publicKey, skewMs);
    const spy = jest.spyOn(axios, 'post').mockImplementation(post as typeof axios.post);
    return { server, spy };
  }

  async function settle(work: Promise<unknown>) {
    const result = work.then(() => 'ok', (e: unknown) => e);
    await jest.runAllTimersAsync();
    return result;
  }

  beforeEach(() => {
    jest.useFakeTimers();
    resetRefreshCooldown();
    resetServerClock();
    jest.spyOn(NetInfo, 'fetch').mockResolvedValue({
      isConnected: true,
      isInternetReachable: true,
    } as Awaited<ReturnType<typeof NetInfo.fetch>>);
    ended = jest.fn();
    off = onSessionEnded(ended);
  });

  afterEach(async () => {
    off();
    jest.restoreAllMocks();
    jest.useRealTimers();
    resetRefreshCooldown();
    resetServerClock();
    await clearTokens();
  });

  it.each([0, 25_000, -25_000])('needs no correction at %i ms', async (skew) => {
    const { server } = await signedIn(skew);
    expect(await settle(refreshTokens())).toBe('ok');
    expect(server.proofs).toHaveLength(1);
  });

  it.each([31_000, -31_000, 5 * 60_000, HOUR, -HOUR, 400 * 24 * HOUR, -400 * 24 * HOUR])(
    'stays signed in at %i ms, and asks only once the next time',
    async (skew) => {
      const { server } = await signedIn(skew);
      expect(await settle(refreshTokens())).toBe('ok');
      expect(getTokensSync()?.refreshToken).toBe('r2');
      expect(getTokensSync()?.recoverySeed).toBeDefined();
      expect(server.proofs).toHaveLength(2);
      // Same operation, so the server can only ever create one successor.
      const [first = '', second = ''] = server.proofs;
      expect(second.split('.')[0]).toBe(first.split('.')[0]);
      expect(second.split('.')[1]).not.toBe(first.split('.')[1]);

      expect(await settle(refreshTokens())).toBe('ok');
      expect(server.proofs).toHaveLength(3);
      expect(ended).not.toHaveBeenCalled();
    }
  );

  it('corrects itself again when the phone clock is changed while the app runs', async () => {
    const { server } = await signedIn(HOUR);
    expect(await settle(refreshTokens())).toBe('ok');
    server.skewMs = 0; // the student fixed the clock
    expect(await settle(refreshTokens())).toBe('ok');
    expect(getTokensSync()?.refreshToken).toBe('r3');
    expect(ended).not.toHaveBeenCalled();
  });

  it('recovers a lost reply on a phone with a wrong clock without a second successor', async () => {
    const { server } = await signedIn(HOUR);
    server.loseReplies(1);
    expect(await settle(refreshTokens())).toBe('ok');
    expect(getTokensSync()?.refreshToken).toBe('r2');
    expect(server.successors()).toBe(1);
    expect(ended).not.toHaveBeenCalled();
  });

  it('keeps the session and the operation when both replies are lost, then recovers', async () => {
    const { server } = await signedIn(-HOUR);
    server.loseReplies(2);
    expect(await settle(refreshTokens())).toMatchObject({ code: 'NETWORK_TIMEOUT' });
    expect(getTokensSync()).toMatchObject({ refreshToken: 'r1' });
    expect(getTokensSync()?.recoveryOperation).toBeDefined();
    resetRefreshCooldown();
    expect(await settle(refreshTokens())).toBe('ok');
    expect(server.successors()).toBe(1);
    expect(ended).not.toHaveBeenCalled();
  });

  it('sends one refresh for many simultaneous callers', async () => {
    const { server } = await signedIn(HOUR);
    const all = Promise.all(Array.from({ length: 8 }, () => refreshTokens()));
    expect(await settle(all)).toBe('ok');
    expect(server.proofs).toHaveLength(2);
    expect(server.successors()).toBe(1);
  });

  it('backs off instead of signing out or looping when correction does not help', async () => {
    const { spy } = await signedIn(0);
    const config = { headers: new AxiosHeaders() };
    spy.mockRejectedValue(
      new AxiosError('refused', 'ERR', config, null, {
        status: 409,
        data: { code: 'REFRESH_PROOF_RETRY', timestamp: 'not a date' },
        statusText: '',
        headers: {},
        config,
      } as AxiosResponse)
    );
    expect(await settle(refreshTokens())).toMatchObject({ status: 409 });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(isRefreshCoolingDown()).toBe(true);
    expect(getTokensSync()?.refreshToken).toBe('r1');
    expect(ended).not.toHaveBeenCalled();
  });

  it('does not stay blocked when the clock is set back during a cooldown', async () => {
    const { spy } = await signedIn(0);
    spy.mockRejectedValue(new AxiosError('timeout', 'ECONNABORTED'));
    await settle(refreshTokens());
    expect(isRefreshCoolingDown()).toBe(true);
    jest.setSystemTime(Date.now() - HOUR);
    expect(isRefreshCoolingDown()).toBe(false);
  });
});
