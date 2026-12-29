/**
 * The production config guard in app.config.ts and the store-facing identity.
 *
 * The guard runs when the config module is evaluated, so every case loads a
 * fresh copy of the module under a controlled environment.
 */

import ar from '../src/i18n/locales/ar.json';
import en from '../src/i18n/locales/en.json';

const GOOD: Record<string, string> = {
  EXPO_PUBLIC_ENV: 'production',
  APP_VARIANT: 'production',
  EAS_BUILD: 'true',
  EXPO_PUBLIC_API_URL: 'https://student-center-api.startuppp3.workers.dev/api/v1',
  EXPO_PUBLIC_USE_MOCKS: 'false',
  EXPO_PUBLIC_SUPPORT_PHONE: '+201101112344',
  EXPO_PUBLIC_SUPPORT_WHATSAPP: '+201101112344',
  EXPO_PUBLIC_SUPPORT_EMAIL: 'support@studentcenter.test',
  EXPO_PUBLIC_PRIVACY_POLICY_URL: 'https://student-dashoard.vercel.app/privacy',
  EXPO_PUBLIC_TERMS_URL: 'https://student-dashoard.vercel.app/terms',
  EXPO_PUBLIC_ACCOUNT_DELETION_URL: 'https://student-dashoard.vercel.app/account-deletion',
};

const KEYS = [...Object.keys(GOOD), 'EXPO_PUBLIC_ANDROID_INTERNAL_QA', 'EAS_BUILD_PLATFORM'];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
});

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

function loadConfig(overrides: Record<string, string | undefined> = {}) {
  const env = { ...GOOD, ...overrides };
  for (const k of KEYS) {
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  type LoadedConfig = {
    name: string;
    version: string;
    runtimeVersion: unknown;
    android: { package: string; googleServicesFile: string; runtimeVersion?: unknown };
    ios: { bundleIdentifier: string; runtimeVersion?: unknown };
    updates: { enabled?: boolean };
  };
  let mod: { default: (ctx: { config: object }) => LoadedConfig } | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('../app.config');
  });
  return mod!.default({ config: {} });
}

describe('production identity', () => {
  it('is Student Center / com.studentcenter.app on both platforms', () => {
    const config = loadConfig();
    expect(config.name).toBe('Student Center');
    expect(config.android.package).toBe('com.studentcenter.app');
    expect(config.ios.bundleIdentifier).toBe('com.studentcenter.app');
  });

  it('keeps the versioned credential writer off legacy Android and iOS runtimes', () => {
    const config = loadConfig();
    expect(config.android.runtimeVersion).toBe('1.0.0-play-auth-v2');
    expect(config.ios.runtimeVersion).toBeUndefined();
    expect(config.runtimeVersion).toBe('1.0.0-auth-v2');
    expect(config.version).toBe('1.0.0');
  });

  it('reads the Firebase file from the GOOGLE_SERVICES_JSON file variable when present', () => {
    const prev = process.env.GOOGLE_SERVICES_JSON;
    process.env.GOOGLE_SERVICES_JSON = '/eas/tmp/google-services.json';
    try {
      expect(loadConfig().android.googleServicesFile).toBe('/eas/tmp/google-services.json');
    } finally {
      if (prev === undefined) delete process.env.GOOGLE_SERVICES_JSON;
      else process.env.GOOGLE_SERVICES_JSON = prev;
    }
  });

  it('names the app Student Center inside the app in both languages', () => {
    expect(en.common.appName).toBe('Student Center');
    expect(ar.common.appName).toBe('Student Center');
  });
});

describe('production build guard', () => {
  it('isolates the internal Android QA binary from production updates', () => {
    const config = loadConfig({
      EXPO_PUBLIC_ANDROID_INTERNAL_QA: 'true',
      EAS_BUILD_PLATFORM: 'android',
      EXPO_PUBLIC_API_URL: 'https://student-center-auth-qa.startuppp3.workers.dev/api/v1',
    });
    expect(config.name).toBe('Student Center QA');
    expect(config.android.package).toBe('com.studentcenter.app');
    expect(config.android.runtimeVersion).not.toBe('1.0.0-play-auth-v2');
    expect(config.updates.enabled).toBe(false);
  });

  it('refuses the live API in an isolated QA binary', () => {
    expect(() => loadConfig({
      EXPO_PUBLIC_ANDROID_INTERNAL_QA: 'true',
      EAS_BUILD_PLATFORM: 'android',
    })).toThrow(/QA API/);
  });
  it('accepts a complete production environment', () => {
    expect(() => loadConfig()).not.toThrow();
  });

  it('refuses mocks', () => {
    expect(() => loadConfig({ EXPO_PUBLIC_USE_MOCKS: 'true' })).toThrow(/USE_MOCKS/);
  });

  it.each([
    'http://student-center-api.startuppp3.workers.dev/api/v1',
    'http://10.0.2.2:3000/api/v1',
    'https://api.example.com/api/v1',
    // Unreachable from Egypt since 2026-12-29.
    'https://student-backend-814y.onrender.com/api/v1',
  ])('refuses the API URL %s', (url) => {
    expect(() => loadConfig({ EXPO_PUBLIC_API_URL: url })).toThrow(/EXPO_PUBLIC_API_URL/);
  });

  it.each([
    'EXPO_PUBLIC_PRIVACY_POLICY_URL',
    'EXPO_PUBLIC_TERMS_URL',
    'EXPO_PUBLIC_ACCOUNT_DELETION_URL',
  ])('refuses a store build without %s', (key) => {
    expect(() => loadConfig({ [key]: undefined })).toThrow(new RegExp(`${key} is not set`));
  });

  it('refuses a non-https legal URL', () => {
    expect(() =>
      loadConfig({ EXPO_PUBLIC_PRIVACY_POLICY_URL: 'http://student-dashoard.vercel.app/privacy' })
    ).toThrow(/EXPO_PUBLIC_PRIVACY_POLICY_URL must use https/);
  });

  it('does not block the local config read that `eas build` does before uploading', () => {
    // Secret EAS variables are not available locally, and dotenv is off.
    expect(() =>
      loadConfig({
        EAS_BUILD: undefined,
        EXPO_PUBLIC_SUPPORT_PHONE: undefined,
        EXPO_PUBLIC_SUPPORT_WHATSAPP: undefined,
        EXPO_PUBLIC_SUPPORT_EMAIL: undefined,
      })
    ).not.toThrow();
  });

  it('does not apply to non-production variants', () => {
    // Staging has its own guard (owner decision D7, __tests__/staging-guard.test.ts):
    // against the production API it needs the acknowledgement its eas.json
    // profile carries. The production-only requirements below still never apply.
    const prev = process.env.STAGING_USES_PRODUCTION_API;
    process.env.STAGING_USES_PRODUCTION_API = 'acknowledged';
    try {
      expect(() =>
        loadConfig({ EXPO_PUBLIC_ENV: 'staging', APP_VARIANT: 'staging', EXPO_PUBLIC_TERMS_URL: undefined })
      ).not.toThrow();
    } finally {
      if (prev === undefined) delete process.env.STAGING_USES_PRODUCTION_API;
      else process.env.STAGING_USES_PRODUCTION_API = prev;
    }
  });
});
