import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { z } from 'zod';

import { stagingTargetsProduction } from './staging-guard';

/**
 * Environment configuration.
 *
 * Everything here comes from EXPO_PUBLIC_* variables which are inlined into
 * the bundle at build time. That means NOTHING in this file may ever be a
 * secret: signing keys, R2 credentials, DRM certificates and license-server
 * secrets all live on the NestJS backend, never in the app.
 */

const boolish = z
  .union([z.boolean(), z.string()])
  .transform((v) => v === true || v === 'true' || v === '1');

const schema = z.object({
  env: z.enum(['development', 'staging', 'production']),
  apiUrl: z.string().url('EXPO_PUBLIC_API_URL must be a valid absolute URL'),
  useMocks: boolish,
  apiTimeout: z.coerce.number().int().positive().max(120_000),
  support: z.object({
    phone: z.string().min(1),
    whatsapp: z.string().min(1),
    email: z.string().email(),
  }),
  features: z.object({
    drm: boolish,
    rootDetection: boolish,
    queryPersistence: boolish,
    wallet: boolish,
    courseActivation: boolish,
    coursePrices: boolish,
    digitalPurchases: boolish,
  }),
  playbackTicketTtlSeconds: z.coerce.number().int().positive(),
  /**
   * Public web pages the stores require to be reachable from inside the app.
   * Optional so development builds work without them; when absent the About
   * screen falls back to contacting support.
   */
  legal: z.object({
    privacyPolicyUrl: z.string().url().optional(),
    termsUrl: z.string().url().optional(),
    accountDeletionUrl: z.string().url().optional(),
  }),
  appVariant: z.string(),
  appVersion: z.string(),
});

export type Env = z.infer<typeof schema>;

function read(): Env {
  const raw = {
    // A release bundle that was not told its environment is production: the
    // relaxed behaviour has to be asked for, never reached by omission.
    env: process.env.EXPO_PUBLIC_ENV ?? (__DEV__ ? 'development' : 'production'),
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:3000/api/v1',
    // Defaults to FALSE. The safe direction is to fail toward the real API:
    // a missing .env should surface as a connection error the developer
    // notices immediately, not as a screen full of convincing fake courses.
    useMocks: process.env.EXPO_PUBLIC_USE_MOCKS ?? 'false',
    apiTimeout: process.env.EXPO_PUBLIC_API_TIMEOUT ?? 20_000,
    support: {
      phone: process.env.EXPO_PUBLIC_SUPPORT_PHONE ?? '+201000000000',
      whatsapp: process.env.EXPO_PUBLIC_SUPPORT_WHATSAPP ?? '+201000000000',
      email: process.env.EXPO_PUBLIC_SUPPORT_EMAIL ?? 'support@example.com',
    },
    features: {
      drm: process.env.EXPO_PUBLIC_ENABLE_DRM ?? 'false',
      rootDetection: process.env.EXPO_PUBLIC_ENABLE_ROOT_DETECTION ?? 'true',
      queryPersistence: process.env.EXPO_PUBLIC_ENABLE_QUERY_PERSISTENCE ?? 'true',
      wallet: process.env.EXPO_PUBLIC_ENABLE_WALLET ?? 'false',
      courseActivation: process.env.EXPO_PUBLIC_ENABLE_COURSE_ACTIVATION ?? 'false',
      coursePrices: process.env.EXPO_PUBLIC_SHOW_COURSE_PRICES ?? 'false',
      digitalPurchases: process.env.EXPO_PUBLIC_ENABLE_DIGITAL_PURCHASES ?? 'false',
    },
    playbackTicketTtlSeconds: process.env.EXPO_PUBLIC_PLAYBACK_TICKET_TTL ?? 300,
    legal: {
      privacyPolicyUrl: process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL || undefined,
      termsUrl: process.env.EXPO_PUBLIC_TERMS_URL || undefined,
      accountDeletionUrl: process.env.EXPO_PUBLIC_ACCOUNT_DELETION_URL || undefined,
    },
    appVariant: (Constants.expoConfig?.extra?.variant as string) ?? 'development',
    // iOS has its own version (`ios.version` in app.config.ts, ahead of
    // Android). The root `version` alone would report the Android version
    // from an iOS build: in the device list, support messages and settings.
    appVersion:
      (Platform.OS === 'ios' ? Constants.expoConfig?.ios?.version : undefined) ??
      Constants.expoConfig?.version ??
      '0.0.0',
  };

  const parsed = schema.safeParse(raw);

  if (!parsed.success) {
    // Fail loudly at startup rather than shipping a half-configured build.
    const issues = parsed.error.issues
      .map((i) => `  • ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(
      `Invalid environment configuration.\n${issues}\n\n` +
        'Check your .env.<variant> file or the EAS build profile in eas.json.'
    );
  }

  assertReleaseApiUrl(parsed.data.apiUrl);

  return parsed.data;
}

/**
 * A RELEASE bundle (`__DEV__` false: store builds, staging builds and every OTA
 * update) must talk to a real HTTPS API.
 *
 * The build-time guard in app.config.ts runs only on EAS *builds*. An
 * `eas update` published without the production environment inlines no
 * EXPO_PUBLIC_API_URL, so the default below (`http://10.0.2.2:3000`, the
 * Android emulator's view of a laptop) would ship to every installed app and
 * every request would fail. Throwing at startup instead means the update
 * crashes on launch, which expo-updates treats as a bad update and rolls back
 * to the embedded bundle - the safe outcome.
 */
export function assertReleaseApiUrl(apiUrl: string, release: boolean = !__DEV__): void {
  if (!release) return;
  let host = '';
  let protocol = '';
  try {
    const parsed = new URL(apiUrl);
    host = parsed.hostname;
    protocol = parsed.protocol;
  } catch {
    // Already rejected by the schema; keep the message below consistent.
  }
  const local =
    host === 'localhost' ||
    host === '10.0.2.2' ||
    host.endsWith('.local') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (protocol !== 'https:' || local) {
    throw new Error(
      `Refusing to start a release build against ${apiUrl}: EXPO_PUBLIC_API_URL ` +
        'must be an https URL of the real API. Publish updates with the EAS ' +
        'environment for the channel (eas update --environment production).'
    );
  }
}

export const env = read();

/**
 * Development conveniences, the important one being that protected content may
 * play on an emulator or a rooted device (services/content-protection.ts).
 *
 * Requires a development BUNDLE as well as the environment name. The name alone
 * is one environment variable: a store build or an `eas update` published with
 * it wrong would have switched the device-integrity check off for every
 * student, with nothing failing to announce it.
 */
export const isDev = __DEV__ && env.env === 'development';
export const isProd = env.env === 'production';

/**
 * Owner decision D7: a staging build talking to the production API (there is
 * no staging backend). Drives the permanent badge in the root layout.
 */
export const stagingUsesProductionApi = stagingTargetsProduction(env.env, env.apiUrl);

/**
 * Mocks are only ever allowed outside production, no matter what the env
 * variable says — this prevents a misconfigured store build from silently
 * serving fake courses.
 */
export const useMocks = env.useMocks && !isProd;
