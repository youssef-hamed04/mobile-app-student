# Student Center · Android release handoff

**Application source:** `86e693392c95dae7619ac4057a7bb8e5b6a6221b`. Build from a `main` commit that contains it and differs from it only in Markdown files. `37e2be4`, named in the earlier handoff, has four defects that students would notice and must not be released.

**Status: do not build yet.** The signed-in checks on this source listed under "Still to verify" are open. If one of them leads to a fix, replace the commit above and run every check again.

## Check out and verify the source

```sh
git clone --branch main https://github.com/youssef-hamed04/mobile-app-student.git
cd mobile-app-student
git merge-base --is-ancestor 86e693392c95dae7619ac4057a7bb8e5b6a6221b HEAD && echo contained
git diff --stat 86e693392c95dae7619ac4057a7bb8e5b6a6221b HEAD
npm ci
npm run typecheck
npm run lint
npm test -- --runInBand
npm test -- --config jest.android.config.js --runInBand
```

The first check must print `contained`, and the diff must list only `.md` files. Use Node 24 LTS and npm 11. Expected results: TypeScript and ESLint report nothing, and each Jest preset passes 655 tests in 47 suites.

EAS generates the native Android project. `android/` is not in the repository.

## What changed since `37e2be4`

- Entering or leaving fullscreen keeps the same native video view.
- A playback session that the server has already ended offers Reload instead of "You're not allowed to play this video".
- Short and DRM lessons close, or open the next lesson, when they end.
- Returning from the activation website keeps the current screen instead of adding another copy.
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

After QA sign-off only, under the project owner's EAS account:

```sh
eas build --platform android --profile production
```

Before uploading, confirm for that build:

- Git commit as verified above, AAB format, store distribution, not debuggable
- package `com.studentcenter.app`, and a versionCode above the highest one in Play Console
- upload certificate that matches Play Console
- production API, and a push notification that arrives

The EAS submit profile sends a draft to the internal track. Test that draft on a physical phone before promoting it.

## Verified on `86e6933`

On an Android 17 emulator:

- Debug builds succeed with the development bundle and with the production bundle.
- 30 of 30 cold starts with the production bundle and 20 of 20 with the development bundle survived.
- Login and registration fields stay above the keyboard at phone, small phone and tablet sizes.
- Registration validation and the university, faculty, department and year lists work. No registration was submitted.

Fullscreen, speed, quality, end of lesson, the view limit, two heavy PDFs and the website's Open App button passed on earlier commits of the same work, not on `86e6933`.

## Still to verify

On `86e6933`, signed in with a QA account:

- Playback after time in the background, around a ticket renewal and after losing the network, without using an extra view
- Fullscreen, seek, speed, quality, rotation, end of lesson and opening the next lesson
- Course PDFs, an owned Library PDF and Math 3
- Open App from the website, and new content appearing after a real activation with a test code
- One complete registration with a test identity
- The production bundle refusing protected content on an emulator

On real hardware:

- Video and PDFs on a physical phone with the production integrity check active
- An Android version older than 17, and a tablet

On iOS, separately: the player, autoplay and website return changes are shared code and have only been tested automatically.

## Known issues

- React Native's renderer crashed once (`MountingCoordinator::pullTransaction`, SIGSEGV) on the first load of a development build. It did not recur in the 50 cold starts above. After release, look for this signature in Play Console, Android vitals.
- The first page of a large PDF is slow, about 20 seconds for 17 MB on the emulator. The media server does not offer partial downloads, so the whole file arrives before page 1 is drawn.
- In landscape, side navigation buttons or a cutout can cover the edges of some screens.
- The PDF reader reopens at page 1 after its renderer crashes.
