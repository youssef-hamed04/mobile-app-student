import NetInfo from '@react-native-community/netinfo';
import axios, { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';

import {
  http,
  isRefreshCoolingDown,
  onSessionEnded,
  refreshTokens,
  resetRefreshCooldown,
} from '@/api/client';
import * as TokenStore from '@/api/token-store';
import * as SecureStorage from '@/services/secure-storage';

const { clearTokens, getTokensSync, setTokens } = TokenStore;

/**
 * Regression: the laptop running the emulator woke up on a bad connection and
 * the student was signed out.
 *
 * Refresh tokens are single-use. The server forgives a repeat for 30 s after
 * the first use, then treats it as theft and ends the session. When a refresh
 * reached the server but its reply was lost, the app waited 30 s AFTER its own
 * timeout before asking again, so the retry always arrived too late.
 */

const OLD = { accessToken: 'a1', refreshToken: 'r1', expiresIn: 900 };
const NEW = { accessToken: 'a2', refreshToken: 'r2', expiresIn: 900 };

const lost = () => new AxiosError('timeout', 'ECONNABORTED');
const reply = { data: { success: true, data: NEW } };
function refused(status: number) {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError('refused', 'ERR', config, null, {
    status,
    // The backend's envelope carries the code both nested and flat.
    data: {
      success: false,
      error: { code: status === 401 ? 'SESSION_EXPIRED' : 'SERVER_ERROR' },
      code: status === 401 ? 'SESSION_EXPIRED' : 'SERVER_ERROR',
    },
    statusText: '',
    headers: {},
    config,
  } as AxiosResponse);
}

describe('a refresh whose reply is lost', () => {
  let post: jest.SpyInstance;

  beforeEach(async () => {
    jest.useFakeTimers();
    resetRefreshCooldown();
    await setTokens(OLD);
    post = jest.spyOn(axios, 'post');
    jest.spyOn(NetInfo, 'fetch').mockResolvedValue({
      isConnected: true,
      isInternetReachable: true,
    } as Awaited<ReturnType<typeof NetInfo.fetch>>);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    resetRefreshCooldown();
    await clearTokens();
  });

  it.each([
    [401, 'PLAYBACK_TICKET_EXPIRED'],
    [403, 'PLAYBACK_DENIED'],
    [401, undefined],
  ])('does not rotate tokens for a playback refusal (%s, %s)', async (status, code) => {
    const adapter = async (config: AxiosResponse['config']) => {
      throw new AxiosError('playback refusal', 'ERR', config, null, {
        status,
        data: { code },
        statusText: '',
        headers: {},
        config,
      });
    };
    post.mockResolvedValue(reply);
    await expect(http.post('/playback/heartbeat', {}, { adapter })).rejects.toMatchObject({
      code: code ?? 'UNAUTHORIZED',
    });
    expect(post).not.toHaveBeenCalled();
    expect(getTokensSync()?.refreshToken).toBe('r1');
  });

  it('reports a storage outage when an auth request fails before token hydration', async () => {
    jest.spyOn(TokenStore, 'getTokensSync').mockReturnValue(null);
    jest.spyOn(TokenStore, 'hydrateTokens').mockRejectedValue(new Error('Keystore unavailable'));
    const adapter = async (config: AxiosResponse['config']) => {
      throw new AxiosError('auth required', 'ERR', config, null, {
        status: 401,
        data: { code: 'UNAUTHORIZED' },
        statusText: '',
        headers: {},
        config,
      });
    };

    await expect(http.get('/auth/me', { adapter })).rejects.toMatchObject({
      code: 'STORAGE_UNAVAILABLE',
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('is asked for again within the server’s 30 s grace, and keeps the session', async () => {
    const ended = jest.fn();
    const off = onSessionEnded(ended);
    post.mockRejectedValueOnce(lost()).mockResolvedValueOnce(reply);

    const started = Date.now();
    const done = refreshTokens();
    await jest.runAllTimersAsync();
    await done;
    off();

    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toEqual({ refreshToken: 'r1' });
    expect(getTokensSync()?.refreshToken).toBe('r2');
    expect(ended).not.toHaveBeenCalled();
    // Both timeouts and the pause between them fit inside the grace.
    const budget = post.mock.calls[0][2].timeout + (Date.now() - started) + post.mock.calls[1][2].timeout;
    expect(budget).toBeLessThanOrEqual(30_000);
  });

  it('is asked for only twice, then left alone for the cooldown', async () => {
    post.mockRejectedValue(lost());
    const done = refreshTokens().catch((e: unknown) => e);
    await jest.runAllTimersAsync();
    await done;
    expect(post).toHaveBeenCalledTimes(2);
    expect(isRefreshCoolingDown(Date.now() + 29_000)).toBe(true);
    expect(getTokensSync()?.refreshToken).toBe('r1');
  });

  it('saves a received successor together and retries only persistence after a write failure', async () => {
    const storage = jest.requireActual<typeof SecureStorage>(
      '@/services/secure-storage',
    );
    const save = storage.secureSet;
    let rejectNextPair = true;
    const nativeWrite = jest.spyOn(storage, 'secureSet').mockImplementation((key, value) => {
      if (key === SecureStorage.SecureKeys.tokenPair && rejectNextPair) {
        rejectNextPair = false;
        return Promise.reject(new Error('native store unavailable'));
      }
      return save(key, value);
    });
    post.mockResolvedValueOnce(reply);

    await expect(refreshTokens()).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    expect(getTokensSync()?.refreshToken).toBe('r2');
    await refreshTokens();

    expect(post).toHaveBeenCalledTimes(1);
    const pairWrites = nativeWrite.mock.calls.filter(([key]) => key === 'auth.tokenPair');
    expect(pairWrites).toHaveLength(2);

    expect(JSON.parse(pairWrites[1]?.[1] ?? 'null')).toMatchObject({
      accessToken: 'a2',
      refreshToken: 'r2',
    });
  });

  it('does not restore tokens when an in-flight refresh finishes after sign-out', async () => {
    post.mockImplementationOnce(async () => {
      await clearTokens();
      return reply;
    });

    await expect(refreshTokens()).rejects.toMatchObject({ code: 'UNKNOWN' });
    expect(getTokensSync()).toBeNull();
    expect(await SecureStorage.secureGet(SecureStorage.SecureKeys.tokenPair)).toBeNull();
  });

  it('is not repeated when the server did answer', async () => {
    post.mockRejectedValue(refused(503));
    const done = refreshTokens().catch((e: unknown) => e);
    await jest.runAllTimersAsync();
    await done;
    expect(post).toHaveBeenCalledTimes(1);
    expect(isRefreshCoolingDown(Date.now() + 29_000)).toBe(true);
  });

  it('still ends the session when the retry is refused', async () => {
    post.mockRejectedValueOnce(lost()).mockRejectedValueOnce(refused(401));
    const done = refreshTokens().catch((e: unknown) => e);
    await jest.runAllTimersAsync();
    await done;
    expect(getTokensSync()).toBeNull();
  });

  // The host's edge answers these itself, possibly after the API has already
  // rotated the token: the same case as no answer at all.
  it.each([502, 504])('asks again straight away after an edge %i', async (status) => {
    post.mockRejectedValueOnce(refused(status)).mockResolvedValueOnce(reply);
    const done = refreshTokens();
    await jest.runAllTimersAsync();
    await done;
    expect(post).toHaveBeenCalledTimes(2);
    expect(getTokensSync()?.refreshToken).toBe('r2');
  });

  it.each([400, 401, 403])('is not signed out by a proxy page with status %i', async (status) => {
    const ended = jest.fn();
    const off = onSessionEnded(ended);
    const page = refused(status);
    (page.response as AxiosResponse).data = '<html>blocked</html>';
    post.mockRejectedValue(page);
    const done = refreshTokens().catch((e: unknown) => e);
    await jest.runAllTimersAsync();
    await done;
    off();
    expect(getTokensSync()?.refreshToken).toBe('r1');
    expect(isRefreshCoolingDown()).toBe(true);
    expect(ended).not.toHaveBeenCalled();
  });

  it.each([
    ['a web page', '<html>welcome to the wifi</html>'],
    ['an empty envelope', { success: true }],
    ['half a pair', { data: { accessToken: 'a2' } }],
  ])('does not replace good credentials with %s', async (_name, data) => {
    post.mockResolvedValue({ data });
    const done = refreshTokens().catch((e: unknown) => e);
    await jest.runAllTimersAsync();
    expect(await done).toMatchObject({ code: 'SERVER_UNREACHABLE' });
    expect(getTokensSync()?.refreshToken).toBe('r1');
    expect(await SecureStorage.secureGet(SecureStorage.SecureKeys.tokenPair)).toContain('r1');
  });

  it('waits only briefly while the phone is offline, where asking costs the server nothing', async () => {
    jest.spyOn(NetInfo, 'fetch').mockResolvedValue({
      isConnected: false,
      isInternetReachable: false,
    } as Awaited<ReturnType<typeof NetInfo.fetch>>);
    post.mockRejectedValue(new AxiosError('Network Error', 'ERR_NETWORK'));
    const done = refreshTokens().catch((e: unknown) => e);
    await jest.runAllTimersAsync();
    await done;
    expect(post).toHaveBeenCalledTimes(1);
    expect(isRefreshCoolingDown(Date.now() + 1_000)).toBe(true);
    expect(isRefreshCoolingDown(Date.now() + 5_000)).toBe(false);
  });
});
