# Student Center · Android release handoff

**Candidate application source** is `main` at `37e2be4f4fee43f68d11b0fd083835830224093f`. This includes the reviewed PDF and mobile UX changes from PRs #9 and #10. **Android QA sign-off is pending.** If QA produces a fix, merge it through review, replace this pin and rerun the checks on the new commit before building.

## Reproduce the candidate

```sh
git clone --branch main https://github.com/youssef-hamed04/mobile-app-student.git
cd mobile-app-student
git rev-parse HEAD
npm ci
npm run typecheck
npm test -- --runInBand
npm test -- --config jest.android.config.js --runInBand
npm run lint
```

Compare HEAD with the candidate above before proceeding. Use Node 24 LTS and npm 11 for parity with verification. The tracked lockfile, Expo config plugins, assets and native content-protection module belong to the checkout. EAS generates the native Android project. Production credentials and Firebase configuration come from the project owner's EAS account.

## Production configuration

Use the **production** build profile and EAS environment for **com.studentcenter.app**. The profile sets `APP_VARIANT=production`, `EXPO_PUBLIC_ENV=production`, `EXPO_PUBLIC_USE_MOCKS=false` and `EXPO_PUBLIC_API_URL=https://student-backend-814y.onrender.com/api/v1`. Android uses the `google-play-production` update channel and `1.0.0-play` runtime. The external activation portal returns via `eduplatform://`.

Verify the production EAS environment has the approved public support phone, WhatsApp and email (`EXPO_PUBLIC_SUPPORT_PHONE`, `EXPO_PUBLIC_SUPPORT_WHATSAPP`, `EXPO_PUBLIC_SUPPORT_EMAIL`) and the three live HTTPS pages (`EXPO_PUBLIC_PRIVACY_POLICY_URL`, `EXPO_PUBLIC_TERMS_URL`, `EXPO_PUBLIC_ACCOUNT_DELETION_URL`). The development values in `.env.example` include placeholders. Keep public bundle variables free of secrets.

Provision `GOOGLE_SERVICES_JSON` as an EAS **file** variable containing the Firebase Android client for the production application ID. Check the corresponding FCM V1 credentials under the existing EAS project. The Firebase client config, FCM service account, Play submission service account and signing keystore serve four different purposes. Keep private keys and signing material in their existing credential stores. Use the existing Play upload keystore and compare its certificate fingerprint with **Play Console → App integrity → Upload key certificate**. Google Play App Signing manages the distribution key.

## Version and build

The read-only EAS production lookup returned **Android versionCode 12** during this handoff. The profile supplied the production API URL, and EAS listed the required public support and legal variables and the `GOOGLE_SERVICES_JSON` file variable. The signed-in Play Console maximum, upload certificate and FCM delivery remain release-engineer checks.

1. In the correct Play Console application, inspect App Bundle Explorer and all release tracks, including testing and drafts. Record the highest version code already used. **12 is the last reported published code. The maximum used code still needs a Console check.**
2. Run `eas build:version:get --platform android --profile production` under the project owner's EAS account. The production profile uses remote versioning with automatic increment. If the counter is missing or lower than the Play maximum, the authorized release engineer should run `eas build:version:set --platform android --profile production` and enter that maximum as the current counter. Preserve any higher EAS counter. The next build increments from that baseline. For example, a confirmed maximum and counter of 12 yields 13. Keep the checked-in Android fallback of 1, app version 1.0.0 and iOS build number 1 intact. [Expo version management](https://docs.expo.dev/build-reference/app-versions/)
3. After Android QA sign-off, the release engineer runs the established Android-only command with the project's EAS CLI (16 or later).

```sh
eas build --platform android --profile production
```

4. Before uploading, confirm the build's Git revision, store distribution, production API, notification setup, Google Play package, upload certificate, non-debuggable manifest, AAB format and actual embedded version code greater than the recorded Play maximum. Development and staging profiles produce internal APKs. A local debug APK can use the production application ID, so the ID alone is insufficient. The configured EAS submission target is an internal-track draft and requires separately authorized Play credentials.

## Acceptance before upload

The independent checkout at the pinned commit installed 1,266 packages from its lockfile. TypeScript passed. Each Jest preset passed 631 tests in 40 suites. Full lint exits with eight pre-existing errors and zero warnings across the query cache, accordion, player and ticket hook. Android prebuild generated the production application ID and scheme. A local debug Metro bundle resolved 2,415 modules and copied 74 assets. The prebuild used a synthetic Firebase client file for configuration validation. Production Firebase delivery and signing still require owner verification.

- Use a dedicated entitled QA account for a heavy course attachment and Library PDF. Scroll, zoom, switch apps, rotate, close both readers and check the watermarks, recovery and notch/cutout clearance. The reader caps live canvases at four and avoids a focus-triggered course PDF reload. Recovery starts a fresh reader and does not guarantee page restoration after process loss.
- Check fullscreen taps, auto-hide, pause, seeking, speed, quality, orientation, last-view dismissal, playback continuity and watch-limit enforcement with authorized video. Exercise a phone and a tablet. Confirm capture protection stays active.
- Check Library on Home and its browse, detail and locked screens for consumption-only access. Exercise login and registration with the Android keyboard visible. Tap Open App on the signed-in deployed activation site and verify the installed app refreshes access.
- Earlier Android debug testing exercised synthetic playback, settings and the Library close target. The tablet System UI stalled. Heavy protected media, real-stream limits and an uninterrupted deployed signed-in handoff still need runtime evidence.
- **iOS separately:** selector sheets share the player window. Automated iOS tests cover them. Native crash confirmation requires an iPhone or simulator, including rotation, speed and quality changes, and notched-reader safe areas.
