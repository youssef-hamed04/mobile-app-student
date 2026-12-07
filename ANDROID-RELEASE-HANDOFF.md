# Student Center · Android release handoff

**Application source:** `024ca2c2ba238e540e7019544fe550ee7de0c5e0`. Build from a `main` commit that contains it and differs from it only in Markdown files. `37e2be4`, named in the earlier handoff, has four defects that students would notice and must not be released.

**Status: ready with limitations.** Build it and upload it to the **internal** track. Do not promote it to students before the checks under "Before promoting to students" pass. If one of them leads to a fix, replace the commit above and run every check again.

## Check out and verify the source

```sh
git clone --branch main https://github.com/youssef-hamed04/mobile-app-student.git
cd mobile-app-student
git merge-base --is-ancestor 024ca2c2ba238e540e7019544fe550ee7de0c5e0 HEAD && echo contained
git diff --stat 024ca2c2ba238e540e7019544fe550ee7de0c5e0 HEAD
npm ci
npm run typecheck
npm run lint
npm test -- --runInBand
npm test -- --config jest.android.config.js --runInBand
```

The first check must print `contained`, and the diff must list only `.md` files. Use Node 24 LTS and npm 11. Expected results: TypeScript and ESLint report nothing, and each Jest preset passes 663 tests in 48 suites.

EAS generates the native Android project. `android/` is not in the repository.

## What changed since `37e2be4`

- Entering or leaving fullscreen keeps the same native video view.
- A playback session that the server has already ended offers Reload instead of "You're not allowed to play this video".
- Short and DRM lessons close, or open the next lesson, when they end.
- Returning from the activation website keeps the current screen instead of adding another copy.
- A tap on the seek bar while a ticket is renewed no longer restarts the lesson.
- A progress save that failed no longer pulls the saved position back when the lesson is opened again.
- The emulator and root exemption for protected content needs a development bundle. A release bundle without `EXPO_PUBLIC_ENV` counts as production.
- The query cache has its own MMKV store. The AsyncStorage database from older builds is deleted on the first start.
- The eight lint errors are fixed without disabling a rule.

`app.config.ts`, `eas.json`, dependencies, native modules, versions and build numbers are unchanged.

## Production configuration

| Setting | Value |
| --- | --- |
| EAS profile and environment | `production` |
| Application ID | `com.studentcenter.app` |
| App version | 1.0.0 |
| API | `https://student-backend-814y.onrender.com/api/v1` |
| Update channel and runtime | `google-play-production`, `1.0.0-play` |
| Scheme used by the activation website | `eduplatform://` |
| Minimum and target SDK of the live Play version | 24 and 36 |

The production EAS environment must hold:

- `EXPO_PUBLIC_SUPPORT_PHONE`, `EXPO_PUBLIC_SUPPORT_WHATSAPP` and `EXPO_PUBLIC_SUPPORT_EMAIL`
- `EXPO_PUBLIC_PRIVACY_POLICY_URL`, `EXPO_PUBLIC_TERMS_URL` and `EXPO_PUBLIC_ACCOUNT_DELETION_URL`, all live HTTPS pages
- `GOOGLE_SERVICES_JSON`, a file variable with the Firebase Android client for `com.studentcenter.app`

`EXPO_PUBLIC_` values are readable in the app, so they must never hold secrets. The Firebase client file, the FCM V1 service account, the Play submission service account and the upload keystore are four separate credentials. Keep them in their existing stores.

Sign with the **existing** upload keystore. Compare its fingerprint with Play Console, App integrity, Upload key certificate. Do not let EAS create a new one.

## Version code

EAS reports versionCode **12** for Android production. Its last finished production build is also 12, from `c4a2fdd` on 16 November 2026. The next build should therefore be **13**.

**Outstanding for the release engineer:** nobody has checked the highest code in Play Console.

1. In Play Console, open App Bundle Explorer and every track, including testing and drafts. Note the highest code used.
2. Run `eas build:version:get --platform android --profile production`.
3. Only if the EAS number is lower than the Play number, run `eas build:version:set --platform android --profile production` and enter the Play number. EAS adds one at the next build.

Leave the `versionCode` of 1 in `app.config.ts` and the iOS build number alone.

## Build and upload

The release engineer runs this, under the project owner's EAS account:

```sh
eas build --platform android --profile production
```

Before uploading, confirm for that build:

- Git commit as verified above, AAB format, store distribution, not debuggable
- package `com.studentcenter.app`, and a versionCode above the highest one in Play Console
- upload certificate that matches Play Console
- production API, and a push notification that arrives

The EAS submit profile sends a draft to the internal track. Test that draft on a physical phone before promoting it.

## Verified on the emulator

Android 17, signed in with the QA account. Playback, PDFs and Library ran in a development bundle, because the production bundle refuses protected content on emulators.

On this source:

- Seek, skip, speed, quality, rotation and a 45 second network loss keep the position
- Seek bar taps during a ticket renewal
- The end of a lesson opens the next one, paused
- A 17 MB and a 3.4 MB course PDF: at most four pages drawn, page kept in the background, memory released on close
- Library browse, item and empty "My documents" screens, without purchase wording
- The activation website's link, cold and warm: same screen kept, no extra copies
- The production bundle refuses video and PDFs on the emulator
- 10 of 10 cold starts of the production bundle

On `86e6933`, the same source without the two position fixes:

- Background returns of 10 to 60 seconds, eight rapid switches, and 400 seconds, after which the player offers Reload and continues at the same position
- Four entries into fullscreen with the same video surfaces
- Login and registration forms at three screen sizes, and registration validation. No registration was submitted
- 30 of 30 cold starts of the production bundle

The website's own Open App button was last tapped on `18bed74`. Its code has not changed since.

The fix for failed progress saves is covered by tests. The fault itself was seen on the emulator.

## Before promoting to students

On the internal track build, with a physical phone:

- Video and PDFs play with the production integrity check active, and screenshots and recordings stay black
- Content activated on the website with a test code appears in the app
- One complete registration with a test identity
- An owned Library PDF, and Math 3
- A push notification arrives

Also worth checking: an Android version older than 17, and a real tablet. Only screen sizes were simulated.

On iOS, separately: the player, progress, autoplay and website return changes are shared code and have only been tested automatically.

## Known issues

- React Native's renderer crashed once (`MountingCoordinator::pullTransaction`, SIGSEGV) on the first load of a development build. It did not recur in 60 later cold starts. After release, look for this signature in Play Console, Android vitals.
- The first page of a large PDF is slow, 20 to 40 seconds for 17 MB on the emulator. The media server does not offer partial downloads, so the whole file arrives before page 1 is drawn: 17 of those seconds were the download, about 3 the viewer itself.
- In landscape, side navigation buttons or a cutout can cover the edges of some screens.
- The PDF reader reopens at page 1 after its renderer crashes.
