import type * as EnvModule from '@/config/env';
import type * as ProtectionModule from '@/services/content-protection';

/**
 * Protected content may run on an emulator or a rooted device only in a
 * development bundle of the development environment. A release bundle (store
 * build or OTA update) must refuse whatever EXPO_PUBLIC_ENV says, including when
 * it is missing, which used to mean "development".
 */
const EMULATOR = { rooted: false, debuggerAttached: false, emulator: true };
const PHONE = { rooted: false, debuggerAttached: false, emulator: false };

async function load(dev: boolean, name: string | undefined, signals: typeof PHONE) {
  jest.resetModules();
  (globalThis as { __DEV__?: boolean }).__DEV__ = dev;
  process.env.EXPO_PUBLIC_API_URL = 'https://api.student.example-host.net/api/v1';
  if (name === undefined) delete process.env.EXPO_PUBLIC_ENV;
  else process.env.EXPO_PUBLIC_ENV = name;

  const subscription = { remove: () => undefined };
  jest.doMock('@/api/client', () => ({ api: { post: jest.fn(async () => undefined) } }));
  jest.doMock('@modules/content-protection', () => ({
    capabilities: { isSupported: true, supportsSecureSurface: true },
    getIntegritySignals: () => signals,
    startDetection: async () => undefined,
    setSecureFlag: async () => undefined,
    isBeingRecorded: () => false,
    hasExternalDisplay: () => false,
    addScreenCaptureListener: () => subscription,
    addScreenRecordingListener: () => subscription,
    addExternalDisplayListener: () => subscription,
  }));
  /* eslint-disable @typescript-eslint/no-require-imports */
  const env = require('@/config/env') as typeof EnvModule;
  const { contentProtection } =
    require('@/services/content-protection') as typeof ProtectionModule;
  /* eslint-enable @typescript-eslint/no-require-imports */
  await contentProtection.initialize();
  return { env, contentProtection };
}

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  (globalThis as { __DEV__?: boolean }).__DEV__ = true;
});

it.each([['production'], ['staging'], ['development'], [undefined]])(
  'a release bundle with EXPO_PUBLIC_ENV=%s refuses protected content on an emulator',
  async (name) => {
    const { env, contentProtection } = await load(false, name, EMULATOR);
    expect(env.isDev).toBe(false);
    expect(contentProtection.canPlayProtectedContent()).toBe(false);
    expect(contentProtection.blockReason()).toBe('integrity');
  }
);

it('a release bundle that was not told its environment is production', async () => {
  const { env, contentProtection } = await load(false, undefined, PHONE);
  expect(env.isProd).toBe(true);
  expect(contentProtection.canPlayProtectedContent()).toBe(true);
});

it('a development bundle still plays on an emulator', async () => {
  const { env, contentProtection } = await load(true, undefined, EMULATOR);
  expect(env.isDev).toBe(true);
  expect(contentProtection.canPlayProtectedContent()).toBe(true);
});
