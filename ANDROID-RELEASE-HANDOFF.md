# Student Center · Android release handoff

**Application source:** `ebd0eb3bfec4c06061d352fab0742d79d9632a74`, the head of `main` after pull request 21. Build from a `main` commit that contains it and differs from it only in Markdown files. Earlier handoffs named `024ca2c` and `37e2be4`; both are superseded.

**Status: ready for Google Play Internal Testing, not for students.** Build it and upload it to the **internal** track. Do not promote it to students before the checks under "Before promoting to students" pass. If one of them leads to a fix, replace the commit above and run every check again.

## Check out and verify the source

```sh
git clone --branch main https://github.com/youssef-hamed04/mobile-app-student.git
cd mobile-app-student
git merge-base --is-ancestor ebd0eb3bfec4c06061d352fab0742d79d9632a74 HEAD && echo contained
git diff --stat ebd0eb3bfec4c06061d352fab0742d79d9632a74 HEAD
npm ci
npm run typecheck
npm run lint
npm test -- --runInBand
npm test -- --config jest.android.config.js --runInBand
```

The first check must print `contained`, and the diff must list only `.md` files. Use Node 24 LTS and npm 11. Expected results: TypeScript and ESLint report nothing, and each Jest preset passes 732 tests in 57 suites.

EAS generates the native Android project. `android/` is not in the repository.

## What changed since `024ca2c`

| Pull request | Merge commit | Change |
| --- | --- | --- |
| 13 | `714cbcb` | PDFs stream into pdf.js, so page 1 no longer waits for the whole file |
| 14 | `678ab9a` | A phone whose WebView is too old for the PDF reader says so and offers the Google Play update page |
| 15 | `c238526` | Screens stay clear of side cutouts and the navigation bar in landscape |
| 16 | `8f57648` | A course activated on the website appears at the top of My courses instead of above the visible area |
| 17 | `803905e` | On slow networks the reader no longer downloads a PDF twice |
| 18 | `9c4b708` | A token refresh that gets no answer is retried at once instead of signing the student out |
| 19 | `cc43cd5` | Offline screens say there is no connection instead of showing an empty list; "Try again" stays visible in landscape |
| 20 | `6ca8210` | A PDF of 12 chunks or less is fetched once, without a separate request for its end |
| 21 | `ebd0eb3` | A PDF download resumes after a network loss of up to about five minutes; a download that cannot resume shows an error instead of loading forever |

`app.config.ts`, `eas.json`, `package.json`, `package-lock.json`, native modules, versions and build numbers are unchanged since `024ca2c`.

## Backend

| | Commit |
| --- | --- |
| `student-backend` `main` | `2b22519` (pull request 44) |
| Running on Render on 9 December 2026 | `3e59bb1` (pull request 43) |

Pull request 44 (`2b22519`) went live on 8 December at 03:28 UTC. At 07:58 and 09:54 UTC the same day, `3e59bb1` was deployed again by hand from the Render dashboard, which removed it. Whoever made that change should confirm it was intended before release. The app works with either commit: pull request 44 only makes the PDF access check faster.

The production web service runs on Render's free instance: 0.15 CPU and 512 MB, spun down when idle. On 9 December the health check took 0.75 to 2.5 seconds and an admin counter 2 to 9 seconds.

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

## Build and upload to Internal Testing

The release engineer runs this, under the project owner's EAS account:

```sh
eas build --platform android --profile production
```

Before uploading, confirm for that build:

- Git commit as verified above, AAB format, store distribution, not debuggable
- package `com.studentcenter.app`, and a versionCode above the highest one in Play Console
- upload certificate that matches Play Console
- production API, and a push notification that arrives

Then:

1. Run `eas submit --platform android --profile production`, or upload the AAB in Play Console under Testing, Internal testing, Create new release.
2. The submit profile creates a **draft** on the internal track. Add release notes and roll out the draft to internal testers only.
3. Add the testers' Google accounts to the internal testing list and send them the opt-in link.
4. Install from that link on a physical phone and run "Before promoting to students".

## PDF measurements

Android 14 emulator, development bundle, the QA student, production API and media Worker. Each row is one cold open. The plain download is a single GET of the same file, made right after, as a measure of the network at that moment.

| Document | Size | First page | Download finished | Downloaded | Plain download |
| --- | --- | --- | --- | --- | --- |
| Math 3, بارت 3 | 616 KB | 7.4 s warm, 15.0 to 20.3 s cold | 5.7 s warm, 10.6 to 11.6 s cold | 616 KB in 2 requests | 1.7 to 2.4 s |
| Math 3, بارت 1 | 2.6 MB | 6.1 s | 5.0 s | 2.6 MB in 2 requests | 3.4 s |
| Mechanics, بارت 1 | 10.0 MB | 15.2 s | 10.7 s | 10.5 MB in 3 requests | 7.0 s |
| Math 1 (B), part 1 review | 16.7 MB, 47 pages | 20.3 s | 24.5 s | 17.5 MB in 4 requests | 12.8 s |
| Math 1 (B), part 2 review | 11.5 MB, 36 pages | 21.1 s | 17.0 s | 12.2 MB in 4 requests | 9.2 s |
| Math 1 (B), part 3 review | 10.0 MB, 28 pages | 18.3 s | 14.5 s | 10.7 MB in 4 requests | 46.0 s (slow network) |
| Math 3, بارت 1 سيفرال, scanned | 8.2 MB, 10 pages | 22.7 s | 17.2 s | 8.7 MB in 3 requests | 8.2 s |

The two small Math 3 files were measured on `ebd0eb3` and on pull request 20, the 10 MB Mechanics file on pull request 20, and the others on pull request 19, which already held pull requests 13 to 18. Pull requests 20 and 21 changed only small files and network failures, so the larger rows still apply. Except for part 1, page 1 was drawn after the whole file had arrived. Part 1's first page was drawn while the download was still running.

- Time to the first byte from the media Worker was 2.3 to 6.2 seconds. A request with a fresh access grant waits for the backend's access check. Before pull request 44 that check took 2.1 to 2.2 seconds. With it deployed, the median for a new check was 1.19 seconds (14 requests, 2 at 2 seconds or more) and 0.25 seconds for a repeat within 10 seconds.
- The reader's process used 190 to 355 MB. The scanned document used the most.
- At most four pages are drawn at once, the watermark is drawn on every page, and pages are freed when the reader closes.
- Closing the reader stops the download within about two seconds: 1.75 MB arrived in the first second after Back, 0.29 MB in the second, then nothing.
- A network loss of 8 seconds during the download: the download resumed and all 47 pages of the 16.7 MB file opened. A loss of 25 seconds: it resumed after the network returned. Before pull request 21, a loss of 8 seconds could leave the reader on "Opening the document…" for good.
- The first page is often slower than the plain download because pdf.js starts drawing only once the parts it needs have arrived, and the emulator shares a busy laptop's CPU. Treat the absolute times as upper bounds, and repeat them on a physical phone.
- No owned Library PDF was measured: the QA student owns none (see "Not verified").

## Android versions

| Android | WebView | Result |
| --- | --- | --- |
| 9 (API 28), Google Play image | Chrome 69 | The reader shows the update message before downloading anything; see below |
| 14 (API 34), large phone | current | Not blocked. PDFs, video, Library and every tab work |
| 17, phone and tablet sizes | current | As in earlier handoffs |

pdf.js 3.11 needs Chromium 92 or later. The reader checks the WebView version before loading a document. On an older one it shows "This phone's web viewer … is too old to show documents. Update it from Google Play, then open this document again", with the watermark still drawn, and an "Update in Google Play" button. The button opens the Play page of the package that draws WebViews: Chrome on Android 7 to 9, Android System WebView from 10.

On the Android 9 Google Play emulator with `ebd0eb3`:

- The message appeared and the app logged `webview-outdated`. No document was downloaded.
- "Update in Google Play" opened `market://details?id=com.android.chrome` in the Play Store. Play asked for a Google sign-in, then offered the Chrome update.
- The update could not be installed on the emulator. Three attempts failed with Play status 6566, because downloads broke off inside the emulator's network while the computer itself downloaded from Google normally. After each failure the student is returned to the message and can try again.
- So a document opening after the update was not seen on Android 9. A current WebView opens the same documents on Android 14.

## Security

Checked on this source and on the production backend:

- The production bundle refuses video and PDFs on an emulator or a rooted device: checked on `ebd0eb3` on the Android 9 emulator, with no ticket issued and no view used. Screenshots and recordings of protected screens come out black (FLAG_SECURE).
- Every PDF page carries the student's watermark. PDF and video access needs a signed, short-lived grant tied to the student and device.
- The live media Worker and backend refused all seven requests sent with forged, expired or missing credentials.
- A student whose access is revoked loses lecture PDFs within about 10 seconds. This is covered by tests against a real database. It was not tried on production.
- Library access fails closed if the access check does not answer. Teachers and admins keep access.
- One device per account and one active session per account are unchanged. On production, the QA account signing in on a second emulator was allowed to sign in, but protected content was refused with `DEVICE_CHANGE_PENDING` until an administrator approved the device change. Clearing the device binding in the dashboard revoked both devices and their sessions; the app reported the session as ended, and the next sign-in was bound as the first device.
- No development bypass is in the production bundle. The emulator exemption needs a development bundle.

## Verified on the emulator

Android 14, signed in with the QA account, development bundle built from `ebd0eb3`. Playback, PDFs and Library ran in a development bundle, because the production bundle refuses protected content on emulators.

On `ebd0eb3`:

- Cold start to Home, signed in, and every tab: Home, Courses, My courses, Search, Profile, Alerts
- Library browse with no purchase wording, and "My documents" empty for an account that owns nothing
- A course page and a course PDF
- Playback accounting, read from the admin watch-limit overview for the QA student. A non-preview Math 1 (B) lesson, limit 3, started at 0 used. About 4.6 minutes were watched across one ticket renewal and a 60 second background: 1 used, 2 left. The lesson was then left and reopened: it offered "Resume from 4:38", resumed at that point and played another minute. It stayed at 1 used, 2 left
- Once, at the end of the first stretch, the emulator's audio decoder failed (`MediaCodecAudioRenderer`). The player recovered, paused at the same position, without input

On the pull request branches before they were merged:

- Landscape on both sides, gesture and three-button navigation: tabs, Library, Profile, lesson page, video player and its panels, PDF reader. No content under the cutout or the navigation bar
- Registration of a new QA account, and activation with a test code from the website's own Open App button. The course appeared at the top of My courses
- Offline: lists say there is no connection; "Try again" stays on screen in landscape

## Before promoting to students

On the internal track build, with a physical phone:

- Video and PDFs play with the production integrity check active, and screenshots and recordings stay black
- Content activated on the website with a test code appears in the app
- An owned Library PDF, and Math 3
- A push notification arrives
- The first page of a 10 to 17 MB PDF on a typical mobile connection
- An Android phone with an outdated WebView, if one is available. The emulator check is described above

Also worth checking: a real tablet. Only screen sizes were simulated.

On iOS, separately: the shared code has only been tested automatically. No iOS build was made or run.

## Not verified

- An owned Library PDF. Buying one for the QA account needs a wallet recharge, which was not approved.
- A push notification for the QA account on `ebd0eb3`. Pushes reached a development build on an emulator on 6 and 7 December.
- Revocation of a single playback ticket on production.
- A PDF opening on Android 9 after the WebView update (see "Android versions").

## Known issues

- React Native's renderer crashed once (`MountingCoordinator::pullTransaction`, SIGSEGV) on the first load of a development build. It has not been seen in a production bundle. After release, look for this signature in Play Console, Android vitals.
- The first page of a 10 to 17 MB PDF takes 15 to 22 seconds on the emulator. The download is most of it.
- The PDF reader reopens at page 1 after its renderer crashes.
- On the dashboard, the unfiltered Courses and Students lists and a course's page stayed on "Loading…" on 9 December. Searching worked.
- The dashboard's "Clear device binding" records the reason "Device change approved from the dashboard", which reads like an approval in the audit log.
