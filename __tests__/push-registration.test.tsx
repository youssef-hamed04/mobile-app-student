/* eslint-disable @typescript-eslint/no-require-imports -- isolateModules needs a fresh require */
import { act, render, waitFor } from '@testing-library/react-native';
import * as React from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';

/**
 * Push registration. Infinix X6728, Android 15, 2026-12-20: the app opened with
 * notifications off, the student allowed them in Android Settings and came
 * back, and two pushes never arrived. Registration ran only at launch, so the
 * backend had no token for the phone until the next cold start.
 */
const TOKEN = 'ExponentPushToken[a]';
let mockStatus = 'denied';
const mockPost = jest.fn();
const mockDelete = jest.fn(async (..._a: unknown[]) => ({ ok: true }));
const mockGetToken = jest.fn(async (..._a: unknown[]) => ({ data: 'ExponentPushToken[a]' }));
const mockChannel = jest.fn(async (..._a: unknown[]) => null);
const mockStore = new Map<string, string>();

jest.mock('@/config/internal-qa', () => ({ isAndroidInternalQa: false, qaStoragePrefix: '' }));
jest.mock('@/config/release-features', () => ({ releaseFeatures: { digitalPurchases: false } }));
jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { eas: { projectId: 'p' } } } },
}));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3, HIGH: 4 },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: (...a: unknown[]) => mockChannel(...a),
  getPermissionsAsync: async () => ({ status: mockStatus, canAskAgain: true }),
  getExpoPushTokenAsync: (...a: unknown[]) => mockGetToken(...a),
  setBadgeCountAsync: async () => true,
}));
jest.mock('@/api/client', () => ({
  api: {
    post: (...a: unknown[]) => mockPost(...a),
    delete: (...a: unknown[]) => mockDelete(...a),
  },
}));
jest.mock('@/services/kv', () => ({
  KvKeys: { pushToken: 'push.token' },
  kv: {
    getString: (k: string) => mockStore.get(k),
    set: (k: string, v: string) => mockStore.set(k, v),
    delete: (k: string) => mockStore.delete(k),
  },
}));

/** The signed-in shell, with everything but registration stubbed out. */
let mockAuth = 'authenticated';
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ status: mockAuth }) }));
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined }) }));
jest.mock('@/hooks/use-translation', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => {
  function Nothing() {
    return null;
  }
  return { Tabs: Object.assign(Nothing, { Screen: Nothing }), Redirect: Nothing };
});

interface Service {
  registerPushToken: () => Promise<string | null>;
  unregisterPushToken: () => Promise<void>;
}
/** A fresh launch: module state is gone, stored values are not. */
function launch(): Service {
  let mod!: Service;
  jest.isolateModules(() => {
    mod = require('../src/services/notifications') as Service;
  });
  return mod;
}

beforeEach(() => {
  mockStatus = 'denied';
  mockAuth = 'authenticated';
  mockStore.clear();
  jest.clearAllMocks();
  mockPost.mockReset().mockResolvedValue({ ok: true });
});

it('registers as soon as permission exists, without a new launch', async () => {
  const app = launch();
  expect(await app.registerPushToken()).toBeNull();
  expect(mockPost).not.toHaveBeenCalled();

  mockStatus = 'granted';
  expect(await app.registerPushToken()).toBe(TOKEN);
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(mockChannel.mock.calls.map((c) => c[0])).toEqual(
    Platform.OS === 'android' ? ['default', 'content', 'account'] : []
  );
});

it('costs nothing on later returns to the foreground', async () => {
  mockStatus = 'granted';
  const app = launch();
  await app.registerPushToken();
  await app.registerPushToken();
  expect(mockGetToken).toHaveBeenCalledTimes(1);
  expect(mockPost).toHaveBeenCalledTimes(1);
});

it('shares one registration between simultaneous calls', async () => {
  mockStatus = 'granted';
  const app = launch();
  await Promise.all([app.registerPushToken(), app.registerPushToken()]);
  expect(mockPost).toHaveBeenCalledTimes(1);
});

it('registers again on the next launch, reviving a token the backend retired', async () => {
  mockStatus = 'granted';
  await launch().registerPushToken();
  await launch().registerPushToken(); // e.g. Build 12 registered it, Build 16 starts
  expect(mockPost).toHaveBeenCalledTimes(2);
});

it('tries again after a failed registration', async () => {
  mockStatus = 'granted';
  const app = launch();
  mockPost.mockRejectedValueOnce(new Error('offline'));
  expect(await app.registerPushToken()).toBeNull();
  expect(await app.registerPushToken()).toBe(TOKEN);
});

it('registers for the next student after a sign-out', async () => {
  mockStatus = 'granted';
  const app = launch();
  await app.registerPushToken();
  await app.unregisterPushToken();
  expect(mockDelete).toHaveBeenCalledTimes(1);
  await app.registerPushToken();
  expect(mockPost).toHaveBeenCalledTimes(2);
});

it('a registration that outlives the sign-out does not stand in for the next student', async () => {
  mockStatus = 'granted';
  const app = launch();
  let answer: (v: unknown) => void = () => undefined;
  mockPost.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  const first = app.registerPushToken();
  for (let i = 0; i < 20 && !mockPost.mock.calls.length; i += 1) await Promise.resolve();
  expect(mockPost).toHaveBeenCalledTimes(1);

  await app.unregisterPushToken();
  const next = app.registerPushToken(); // the next student, the old answer still out
  answer({ ok: true });
  expect(await first).toBeNull();
  expect(await next).toBe(TOKEN);
  expect(mockPost).toHaveBeenCalledTimes(2);
});

describe('the signed-in shell', () => {
  // The first load of the shell compiles its whole import tree.
  beforeAll(() => void require('../src/app/(tabs)/_layout'), 60_000);

  async function openAppThenAllowInSettings() {
    const listeners: ((s: AppStateStatus) => void)[] = [];
    AppState.currentState = 'active';
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, fn) => {
      listeners.push(fn as (s: AppStateStatus) => void);
      return { remove: () => undefined } as never;
    });
    const Shell = (require('../src/app/(tabs)/_layout') as { default: React.ComponentType }).default;
    const flush = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
    render(<Shell />);
    await flush();
    expect(mockPost).not.toHaveBeenCalled();
    mockStatus = 'granted';
    act(() => { for (const s of ['background', 'active'] as const) listeners.forEach((fn) => fn(s)); });
    await flush();
    spy.mockRestore();
  }

  it('registers when the student comes back from the system settings', async () => {
    await openAppThenAllowInSettings();
    await waitFor(() =>
      expect(mockPost).toHaveBeenCalledWith(
        '/notifications/devices',
        expect.objectContaining({ token: TOKEN })
      )
    );
  });

  it('registers nothing for a signed-out student', async () => {
    mockAuth = 'unauthenticated';
    await openAppThenAllowInSettings();
    expect(mockPost).not.toHaveBeenCalled();
  });
});
