import type * as TokenStore from '@/api/token-store';

const mockStorage = new Map<string, string>();
let mockUnavailableKey: string | null = null;

jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => {
    if (key === mockUnavailableKey) throw new Error('Secure storage temporarily unavailable');
    return mockStorage.get(key) ?? null;
  },
  setItemAsync: async (key: string, value: string) => void mockStorage.set(key, value),
  deleteItemAsync: async (key: string) => void mockStorage.delete(key),
}));

describe('token persistence across app starts', () => {
  beforeEach(() => {
    mockStorage.clear();
    mockUnavailableKey = null;
  });

  it('loads an existing pair then restores a coherent successor on the next cold start', async () => {
    mockStorage.set('auth.accessToken', 'legacy-access');
    mockStorage.set('auth.refreshToken', 'legacy-refresh');
    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof TokenStore>('@/api/token-store');
      await expect(store.hydrateTokens()).resolves.toMatchObject({ refreshToken: 'legacy-refresh' });
      await store.setTokens({ accessToken: 'successor-access', refreshToken: 'successor-refresh' });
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
