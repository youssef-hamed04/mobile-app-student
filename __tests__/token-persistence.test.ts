import type * as TokenStore from '@/api/token-store';

const mockStorage = new Map<string, string>();
let mockUnavailableKey: string | null = null;
let mockBlockedWriteKey: string | null = null;
let mockBlockedDeleteKey: string | null = null;

jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => {
    if (key === mockUnavailableKey) throw new Error('Secure storage temporarily unavailable');
    return mockStorage.get(key) ?? null;
  },
  setItemAsync: async (key: string, value: string) => {
    if (key === mockBlockedWriteKey) throw new Error('Credential write interrupted');
    mockStorage.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    if (key === mockBlockedDeleteKey) throw new Error('Legacy credential cleanup interrupted');
    mockStorage.delete(key);
  },
}));

describe('token persistence across app starts', () => {
  beforeEach(() => {
    mockStorage.clear();
    mockUnavailableKey = null;
    mockBlockedWriteKey = null;
    mockBlockedDeleteKey = null;
  });

  it('isolates QA hydration, writes, and sign-out from installed production credentials', async () => {
    const previous = process.env.EXPO_PUBLIC_ANDROID_INTERNAL_QA;
    process.env.EXPO_PUBLIC_ANDROID_INTERNAL_QA = 'true';
    try {
      mockStorage.set('auth.accessToken', 'production-access');
      mockStorage.set('auth.refreshToken', 'production-refresh');
      await jest.isolateModulesAsync(async () => {
        const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
        await expect(store.hydrateTokens()).resolves.toBeNull();
        await store.setTokens({ accessToken: 'qa-access', refreshToken: 'qa-refresh' });
        expect(mockStorage.get('internal-qa14.auth.tokenPair')).toContain('qa-refresh');
        await store.clearTokens();
      });
      expect(mockStorage.has('internal-qa14.auth.tokenPair')).toBe(false);
      expect(mockStorage.get('auth.refreshToken')).toBe('production-refresh');
      expect(mockStorage.get('auth.accessToken')).toBe('production-access');
    } finally {
      if (previous === undefined) delete process.env.EXPO_PUBLIC_ANDROID_INTERNAL_QA;
      else process.env.EXPO_PUBLIC_ANDROID_INTERNAL_QA = previous;
    }
  });

  it('recovers the same pending refresh operation after the process exits', async () => {
    const seed = 'a'.repeat(64);
    const operation = 'b'.repeat(32);
    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
      await store.setTokens({ accessToken: 'a', refreshToken: 'r', recoverySeed: seed });
      await store.persistRefreshOperation((await store.hydrateTokens())!, operation);
    });
    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
      await expect(store.hydrateTokens()).resolves.toMatchObject({ refreshToken: 'r', recoverySeed: seed, recoveryOperation: operation });
    });
  });

  it('does not delete legacy credentials until the new atomic record has been written', async () => {
    mockStorage.set('auth.accessToken', 'legacy-access');
    mockStorage.set('auth.refreshToken', 'legacy-refresh');
    mockBlockedWriteKey = 'auth.tokenPair';

    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
      await expect(store.hydrateTokens()).resolves.toMatchObject({ refreshToken: 'legacy-refresh' });
      await expect(store.setTokens({ accessToken: 'current-access', refreshToken: 'current-refresh' }))
        .rejects.toThrow('Credential write interrupted');
      expect(mockStorage.has('auth.tokenPair')).toBe(false);
      expect(mockStorage.get('auth.accessToken')).toBe('legacy-access');
      expect(mockStorage.get('auth.refreshToken')).toBe('legacy-refresh');

      mockBlockedWriteKey = null;
      await expect(store.flushPendingTokens()).resolves.toBe(true);
      expect(mockStorage.has('auth.accessToken')).toBe(false);
      expect(mockStorage.has('auth.refreshToken')).toBe(false);
    });
  });

  it('loads an existing pair then restores a coherent successor on the next cold start', async () => {
    mockStorage.set('auth.accessToken', 'legacy-access');
    mockStorage.set('auth.refreshToken', 'legacy-refresh');
    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
      await expect(store.hydrateTokens()).resolves.toMatchObject({ refreshToken: 'legacy-refresh' });
      await store.setTokens({ accessToken: 'successor-access', refreshToken: 'successor-refresh' });
      expect(JSON.parse(mockStorage.get('auth.tokenPair') ?? 'null')).toMatchObject({
        version: 1,
        accessToken: 'successor-access',
        refreshToken: 'successor-refresh',
      });
    });

    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
      await expect(store.hydrateTokens()).resolves.toMatchObject({
        accessToken: 'successor-access',
        refreshToken: 'successor-refresh',
      });
      await store.clearTokens();
    });

    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
      await expect(store.hydrateTokens()).resolves.toBeNull();
    });
  });

  it('cleans up legacy credentials after a restart interrupts the migration', async () => {
    mockStorage.set('auth.accessToken', 'legacy-access');
    mockStorage.set('auth.refreshToken', 'legacy-refresh');
    mockBlockedDeleteKey = 'auth.refreshToken';

    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
      await store.setTokens({ accessToken: 'current-access', refreshToken: 'current-refresh' });
      expect(mockStorage.get('auth.refreshToken')).toBe('legacy-refresh');
    });

    mockBlockedDeleteKey = null;
    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
      await expect(store.hydrateTokens()).resolves.toMatchObject({ refreshToken: 'current-refresh' });
      expect(mockStorage.has('auth.refreshToken')).toBe(false);
    });
  });

  it.each(['', '{', '{"version":99,"accessToken":"future-a","refreshToken":"future-r"}'])(
    'does not restore outdated credentials when the canonical record is unsupported (%s)',
    async (serialized) => {
      mockStorage.set('auth.tokenPair', serialized);
      mockStorage.set('auth.accessToken', 'legacy-access');
      mockStorage.set('auth.refreshToken', 'legacy-refresh');
      await jest.isolateModulesAsync(async () => {
        const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
        await expect(store.hydrateTokens()).resolves.toBeNull();
        expect(mockStorage.get('auth.tokenPair')).toBe(serialized);
      });
    }
  );

  it('does not resurrect a legacy pair when the canonical pair is corrupt', async () => {
    mockStorage.set('auth.tokenPair', '{');
    mockStorage.set('auth.accessToken', 'legacy-access');
    mockStorage.set('auth.refreshToken', 'legacy-refresh');
    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
      await expect(store.hydrateTokens()).resolves.toBeNull();
    });
  });

  it('retries a temporarily unreadable canonical pair without restoring old credentials', async () => {
    mockStorage.set('auth.accessToken', 'legacy-access');
    mockStorage.set('auth.refreshToken', 'legacy-refresh');
    mockStorage.set('auth.tokenPair', JSON.stringify({ accessToken: 'new-a', refreshToken: 'new-r' }));
    mockUnavailableKey = 'auth.tokenPair';

    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
      await expect(store.hydrateTokens()).rejects.toThrow('Secure storage temporarily unavailable');
      expect(store.getTokensSync()).toBeNull();
      mockUnavailableKey = null;
      await expect(store.hydrateTokens()).resolves.toMatchObject({ refreshToken: 'new-r' });
    });
  });
});
