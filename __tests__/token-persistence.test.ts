const mockStorage = new Map<string, string>();

jest.mock('@/services/secure-storage', () => ({
  SecureKeys: { tokenPair: 'pair', accessToken: 'access', refreshToken: 'refresh' },
  secureGet: async (key: string) => mockStorage.get(key) ?? null,
  secureSet: async (key: string, value: string) => void mockStorage.set(key, value),
  secureDelete: async (key: string) => void mockStorage.delete(key),
  secureClearSession: async () => mockStorage.clear(),
}));

describe('token persistence across app starts', () => {
  beforeEach(() => mockStorage.clear());

  it('loads an existing pair then restores a coherent successor on the next cold start', async () => {
    mockStorage.set('access', 'legacy-access');
    mockStorage.set('refresh', 'legacy-refresh');
    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof import('@/api/token-store')>('@/api/token-store');
      await expect(store.hydrateTokens()).resolves.toMatchObject({ refreshToken: 'legacy-refresh' });
      await store.setTokens({ accessToken: 'successor-access', refreshToken: 'successor-refresh' });
    });

    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof import('@/api/token-store')>('@/api/token-store');
      await expect(store.hydrateTokens()).resolves.toMatchObject({
        accessToken: 'successor-access',
        refreshToken: 'successor-refresh',
      });
      await store.clearTokens();
    });

    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof import('@/api/token-store')>('@/api/token-store');
      await expect(store.hydrateTokens()).resolves.toBeNull();
    });
  });

  it('does not resurrect a legacy pair when the canonical pair is corrupt', async () => {
    mockStorage.set('pair', '{');
    mockStorage.set('access', 'legacy-access');
    mockStorage.set('refresh', 'legacy-refresh');
    await jest.isolateModulesAsync(async () => {
      const store = jest.requireActual<typeof import('@/api/token-store')>('@/api/token-store');
      await expect(store.hydrateTokens()).resolves.toBeNull();
    });
  });
});
