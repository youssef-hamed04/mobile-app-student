import * as fs from 'fs';
import * as path from 'path';

import { applyRate } from '@/features/video/playerLifecycle';

/**
 * App-wide content protection wiring.
 *
 *   1. `initialize()` arms the secure flag for the whole app. On iOS that is
 *      what turns on the app-switcher privacy overlay from launch: it used to
 *      wait for the first protected screen's `acquire()`.
 *   2. Nothing in the app ever turns the flag OFF. FLAG_SECURE is set before
 *      the first frame in MainActivity and must stay set for every screen.
 *   3. On iOS the privacy shield covers the app while the screen is recorded
 *      or mirrored; on Android FLAG_SECURE already blanks the window.
 *
 * `SCREEN_CAPTURE_PROTECTION_ENABLED` (src/constants) must be ON. It was turned
 * off once, temporarily, for the App Store preview recording (054ed56); the
 * 'capture-protection switch' block below fails if it is ever left off, and
 * pins that every capture protection is wired while it is on.
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SCREEN_CAPTURE_PROTECTION_ENABLED } = require('@/constants') as {
  SCREEN_CAPTURE_PROTECTION_ENABLED: boolean;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const OS: string = require('react-native').Platform.OS;

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('contentProtection.initialize', () => {
  it('turns the secure flag on once, app-wide, and never off', async () => {
    const setSecureFlag = jest.fn(async (enabled: boolean) => enabled);

    await jest.isolateModulesAsync(async () => {
      jest.doMock('@modules/content-protection', () => ({
        ...jest.requireActual('@modules/content-protection/src/index.web.ts'),
        capabilities: {
          isSupported: true,
          platform: 'ios',
          supportsSecureFlag: false,
          supportsCaptureDetection: true,
          supportsRecordingDetection: true,
          supportsSecureSurface: true,
        },
        setSecureFlag,
      }));

      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { contentProtection } = require('@/services/content-protection');
      await contentProtection.initialize();
      // A second call (fast refresh, remount) must not toggle anything.
      await contentProtection.initialize();
    });

    expect(setSecureFlag).toHaveBeenCalledTimes(1);
    expect(setSecureFlag).toHaveBeenCalledWith(true);
  });

  it('no app source ever clears the secure flag', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          if (/setSecureFlag\(\s*false\s*\)/.test(fs.readFileSync(full, 'utf8'))) {
            offenders.push(path.relative(ROOT, full));
          }
        }
      }
    };
    walk(path.join(ROOT, 'src'));
    expect(offenders).toEqual([]);
  });

  it('the config plugin applies FLAG_SECURE in MainActivity for every build type', () => {
    const plugin = read('modules/content-protection/app.plugin.js');
    expect(plugin).toMatch(/window\.setFlags\(\s*WindowManager\.LayoutParams\.FLAG_SECURE/);
    // No debug-only escape hatch around the flag.
    expect(plugin).not.toMatch(/BuildConfig\.DEBUG/);
  });
});

describe('capture-protection switch', () => {
  it('is ON: screenshot and recording protection must never ship switched off', () => {
    expect(SCREEN_CAPTURE_PROTECTION_ENABLED).toBe(true);
  });

  it('screenshots and recordings are listened to, and an active recording blocks playback', async () => {
    const addScreenCaptureListener = jest.fn(() => ({ remove() {} }));
    const addScreenRecordingListener = jest.fn(() => ({ remove() {} }));
    const addExternalDisplayListener = jest.fn(() => ({ remove() {} }));
    let state: { recording: boolean; available: boolean } | undefined;
    let canPlay: boolean | undefined;

    await jest.isolateModulesAsync(async () => {
      jest.doMock('@modules/content-protection', () => ({
        ...jest.requireActual('@modules/content-protection/src/index.web.ts'),
        capabilities: {
          isSupported: true,
          platform: OS,
          supportsSecureFlag: OS === 'android',
          supportsCaptureDetection: true,
          supportsRecordingDetection: true,
          supportsSecureSurface: true,
        },
        setSecureFlag: jest.fn(async (enabled: boolean) => enabled),
        // The native side reports an active recording (e.g. QuickTime / Control Center).
        isBeingRecorded: () => true,
        addScreenCaptureListener,
        addScreenRecordingListener,
        addExternalDisplayListener,
      }));
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { contentProtection } = require('@/services/content-protection');
      await contentProtection.initialize();
      state = contentProtection.getState();
      canPlay = contentProtection.canPlayProtectedContent();
    });

    expect(addScreenCaptureListener).toHaveBeenCalledTimes(1);
    expect(addScreenRecordingListener).toHaveBeenCalledTimes(1);
    expect(addExternalDisplayListener).toHaveBeenCalledTimes(1);
    // The recording already running at launch is picked up and blocks playback.
    expect(state?.recording).toBe(true);
    expect(state?.available).toBe(true);
    expect(canPlay).toBe(false);
  });

  it('every protected surface follows the switch', () => {
    const sites: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx$/.test(entry.name)) {
          const src = fs.readFileSync(full, 'utf8');
          for (const m of src.matchAll(/<SecureContentView\s+([^>]*)>/g)) {
            sites.push(`${path.relative(ROOT, full)}: ${(m[1] ?? '').includes('enabled={SCREEN_CAPTURE_PROTECTION_ENABLED}')}`);
          }
        }
      }
    };
    walk(path.join(ROOT, 'src'));
    expect(sites.length).toBe(3);
    expect(sites.every((s) => s.endsWith('true'))).toBe(true);
  });
});

describe('PrivacyShield capture cover', () => {
  // Required lazily: loading it at collection time would load the protection
  // module before the isolated registry above can mock it.
  const coversForCapture = (os: string, state: { recording: boolean; externalDisplay: boolean }) =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@/components/feedback/PrivacyShield').coversForCapture(os, state);

  it.each([
    ['ios', { recording: true, externalDisplay: false }, true],
    ['ios', { recording: false, externalDisplay: true }, true],
    ['ios', { recording: false, externalDisplay: false }, false],
    // FLAG_SECURE already blanks the Android window; no app-wide cover.
    ['android', { recording: true, externalDisplay: true }, false],
  ])('%s %o -> %s', (os, state, expected) => {
    expect(coversForCapture(os, state)).toBe(expected);
  });
});

describe('playback speed keeps the voice pitch', () => {
  const player = read('src/features/video/ProtectedVideoPlayer.tsx');

  it('expo-video defaults pitch correction OFF on Android, so the app must turn it on', () => {
    const native = read(
      'node_modules/expo-video/android/src/main/java/expo/modules/video/player/VideoPlayer.kt'
    );
    // If this ever flips upstream the explicit setting below stays harmless.
    expect(native).toMatch(/var preservesPitch = false/);
  });

  it('sets preservesPitch before the rate when a native player is created', () => {
    const setup = player.slice(player.indexOf('const configurePlayer'));
    expect(setup).toMatch(/^[^}]*applyRate\(p, usePlayerStore\.getState\(\)\.rate\);/);

    const writes: string[] = [];
    const native = {
      set preservesPitch(v: boolean) {
        writes.push(`pitch ${v}`);
      },
      set playbackRate(v: number) {
        writes.push(`rate ${v}`);
      },
    };
    applyRate(native as never, 1.5);
    expect(writes).toEqual(['pitch true', 'rate 1.5']);
  });

  it('re-applies pitch correction whenever the speed changes', () => {
    expect(player).toMatch(/applyRate\(player, rate\);\s*\}, \[player, rate\]\);/);
  });
});

describe('iOS protection wiring', () => {
  const secureView = read('modules/content-protection/ios/SecureContentView.swift');

  it('mounts New Architecture children inside the secure canvas, not beside it', () => {
    // React Native 0.86 renders only with Fabric, which mounts children through
    // mountChildComponentView and never calls insertReactSubview.
    expect(secureView).toMatch(
      /override func mountChildComponentView\(_ childComponentView: UIView, index: Int\) \{\s*contentHost\.insertSubview\(childComponentView, at: index\)/
    );
    expect(secureView).toMatch(/override func unmountChildComponentView\(_ childComponentView: UIView, index: Int\)/);
  });

  it('routes touches into the hosted content past the non-interactive text field', () => {
    expect(secureView).toMatch(/field\.isUserInteractionEnabled = false/);
    expect(secureView).toMatch(/override func hitTest\(_ point: CGPoint, with event: UIEvent\?\) -> UIView\?/);
    expect(secureView).toMatch(/contentHost\.hitTest\(local, with: event\)/);
  });

  it('does not call an Apple silicon Mac jailbroken for having macOS system files', () => {
    // An iPhone app on a Mac sees the Mac's file system, where /bin/bash and
    // /usr/sbin/sshd ship with macOS. Build 1.0.3 reported every such Mac as
    // "rooted" and refused all protected lessons (INTEGRITY_FAILED 2026-12-17).
    const module = read('modules/content-protection/ios/ContentProtectionModule.swift');
    const body = module.slice(module.indexOf('private func isJailbroken()'));
    const macGuard = body.indexOf('if !ProcessInfo.processInfo.isiOSAppOnMac {');
    const pathList = body.indexOf('"/Applications/Cydia.app"');
    const pathCheck = body.indexOf('paths.contains(where:');
    const sandboxProbe = body.indexOf('"/private/jailbreak-probe.txt"');
    expect(macGuard).toBeGreaterThan(-1);
    // The path list is consulted only off a Mac...
    expect(macGuard).toBeLessThan(pathList);
    expect(pathList).toBeLessThan(pathCheck);
    // ...and the sandbox-escape probe still runs everywhere, Mac included.
    expect(sandboxProbe).toBeGreaterThan(pathCheck);
    expect(body.slice(macGuard, sandboxProbe)).toMatch(/\}\s*\n\s*\/\/ A sandboxed app cannot write outside its container\./);
  });

  it('keeps protected video off AirPlay routing', () => {
    expect(read('src/features/video/ProtectedVideoPlayer.tsx')).toMatch(/p\.allowsExternalPlayback = false;/);
  });

  it('the attachment PDF page may load on iOS (base-URL navigation is allowed)', () => {
    const viewer = read('src/app/viewer/[attachmentId].tsx');
    expect(viewer).toMatch(/req\.url === origin \|\| req\.url === `\$\{origin\}\/`/);
  });

  it('localizes the native privacy overlay and the photo permission prompt', () => {
    expect(read('modules/content-protection/ios/ContentProtectionModule.swift')).toMatch(
      /label\.text = privacyOverlayText/
    );
    expect(read('src/components/feedback/PrivacyShield.tsx')).toMatch(
      /setPrivacyOverlayText\(overlayText\)/
    );
    const ar = JSON.parse(read('assets/locales/ios/ar.json'));
    expect(ar.ios.NSPhotoLibraryUsageDescription).toMatch(/[؀-ۿ]/);
    // Only under `ios`: Expo writes top-level locale keys into Android's
    // values-b+ar/strings.xml too, where an iOS-only key fails the release
    // lint (ExtraTranslation) and the Android build (EAS af200148, vc 12).
    expect(Object.keys(ar)).toEqual(['ios']);
    expect(read('app.config.ts')).toMatch(/ar: '\.\/assets\/locales\/ios\/ar\.json'/);
  });
});
