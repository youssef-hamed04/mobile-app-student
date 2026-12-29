# Student Center · Android release handoff

**Application source:** `14dd66c`, the head of `main` after pull request 23. Build from a `main` commit that contains it and differs from it only in Markdown files. Earlier handoffs named `024ca2c`, `37e2be4` and `ebd0eb3`; all are superseded.

**Status: ready for Google Play Internal Testing, not for students.** Build it and upload it to the **internal** track. Do not promote it to students before the checks under "Before promoting to students" pass. If one of them leads to a fix, replace the commit above and run every check again.

| Repository | `main` on 9 December 2026 | Deployed |
| --- | --- | --- |
| `mobile-app-student` | `14dd66c` (pull request 23) | Not deployed. The release engineer builds it |
| `student-backend` | `a861775` (pull request 46) | Render, live since 18:17 UTC on 9 December |
| `student-dashboard` | `7e21d2c` (pull request 15) | Vercel, `student-dashoard.vercel.app` |

No commits by other agents landed on any of the three `main` branches after these.

## Check out and verify the source

```sh
git clone --branch main https://github.com/youssef-hamed04/mobile-app-student.git
cd mobile-app-student
git merge-base --is-ancestor 14dd66c HEAD && echo contained
git diff --stat 14dd66c HEAD
npm ci
npm run typecheck
npm run lint
npm test -- --runInBand
npm test -- --config jest.android.config.js --runInBand
```

The first check must print `contained`, and the diff must list only `.md` files. Use Node 24 LTS and npm 11. Expected results: TypeScript and ESLint report nothing, and each Jest preset passes 735 tests in 58 suites.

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
| 22 | `a9362b8` | This handoff only |
| 23 | `14dd66c` | Tapping an alert marks it read. Before, the request was never sent and the badge stayed until "Mark all as read" |

`app.config.ts`, `eas.json`, `package.json`, `package-lock.json`, native modules, versions and build numbers are unchanged since `024ca2c`. Pull request 23 changes two TypeScript files and adds a test, so the native build is unaffected.

### Pull request 23

Found on Android with the QA account: tapping a notification opened its screen, but it stayed unread. `useMarkNotificationRead` ran its optimistic list update on every cached query under `notifications`. That includes the unread count, which has no pages, so the update threw before the request was sent. It now updates the lists only.

`__tests__/notification-mark-read.test.tsx` covers the request, the optimistic read and the rollback; all three tests fail without the fix. Retested on the emulator with the fix bundle: one tap cleared the badge in 4 seconds.

## Backend and dashboard

- **Backend pull request 46** (`a861775`): page lists and counters read without a batch transaction. That saves one round trip from Oregon to the Frankfurt database per query. Through the dashboard, warm calls fell:

  | Call | Before | After |
  | --- | --- | --- |
  | Student list | 1.6 s | 1.0–1.35 s |
  | Courses | 1.6–1.8 s | 0.9–1.3 s |
  | Support counters | 1.6–2.0 s | 0.95–1.0 s |
  | Teachers | 1.8 s | 0.85–0.95 s |

- **Dashboard pull request 15** (`7e21d2c`): "Clear device binding" now records the reason "Device binding cleared from the dashboard" (`DEVICE_REVOKE`), not a device-change approval. Verified in the production audit log.
- **The 8 December rollback:** another agent re-deployed `3e59bb1` from the Render dashboard while changing environment variables. It was not a response to a fault. `main` now runs.
- **Hosting:** the web service is on Render's free instance in Oregon. The database is Neon in Frankfurt and sleeps when idle.
  - The first call after idle takes 8.5 to 10 seconds while the database wakes.
  - Each warm query pays the transatlantic round trip.
  - Moving the service next to the database, or keeping the database awake, would remove most of the remaining wait. That is a hosting and cost decision, and it was not made.

## Production configuration

| Setting | Value |
| --- | --- |
| EAS profile and environment | `production` |
| Application ID | `com.studentcenter.app` |
| App version | 1.0.0 |
| API | `https://student-center-api.startuppp3.workers.dev/api/v1` |
| Update channel and runtime | `google-play-production`, `1.0.0-play` |
| Scheme used by the activation website | `eduplatform://` |
| Minimum and target SDK of the live Play version | 24 and 36 |

The production EAS environment must hold:

- `EXPO_PUBLIC_SUPPORT_PHONE`, `EXPO_PUBLIC_SUPPORT_WHATSAPP` and `EXPO_PUBLIC_SUPPORT_EMAIL`
- `EXPO_PUBLIC_PRIVACY_POLICY_URL`, `EXPO_PUBLIC_TERMS_URL` and `EXPO_PUBLIC_ACCOUNT_DELETION_URL`, all live HTTPS pages
- `GOOGLE_SERVICES_JSON`, a file variable with the Firebase Android client for `com.studentcenter.app`

`EXPO_PUBLIC_` values are readable in the app, so they must never hold secrets. These are four separate credentials; keep each in its existing store:

- the Firebase client file;
- the FCM V1 service account;
- the Play submission service account;
- the upload keystore.

Sign with the **existing** upload keystore. Compare its fingerprint with Play Console, App integrity, Upload key certificate. Do not let EAS create a new one.

## Version code

EAS reports versionCode **12** for Android production. Its last finished production build is also 12, from `c4a2fdd` on 16 November 2026. The next build should therefore be **13**, subject to Play Console.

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
- production API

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
| Library, owned: Manufacture, Revision Mid term | 25.8 MB, 42 pages | 24.6 s; reopen about 22 s | 25.8 s | 25.8 MB | not measured |

Which source each row was measured on:

- The two small Math 3 files: `ebd0eb3` and pull request 20.
- The 10 MB Mechanics file: pull request 20.
- The Library document: `ebd0eb3`, on 9 December.
- All others: pull request 19, which already held pull requests 13 to 18.

Pull requests 20 to 23 do not touch the large-file path, so these rows still apply. Except for part 1, page 1 was drawn after the whole file had arrived. Part 1's first page was drawn while the download was still running.

- Time to the first byte from the media Worker was 2.3 to 7 seconds. A request with a fresh access grant waits for the backend's access check: a median of 1.19 seconds for a new check, 0.25 seconds for a repeat within 10 seconds.
- The reader's process used 190 to 355 MB. The scanned document used the most.
- At most four pages are drawn at once, the watermark is drawn on every page, and pages are freed when the reader closes.
- Closing the reader stops the download within about two seconds.
- Network loss during the download:
  - 8 seconds: the download resumed and all 47 pages of the 16.7 MB file opened.
  - 25 seconds: it resumed after the network returned.
- The first page is often slower than the plain download, for two reasons: pdf.js starts drawing only once the parts it needs have arrived, and the emulator shares a busy laptop's CPU. Treat the absolute times as upper bounds, and repeat them on a physical phone.

## Android versions

| Android | WebView | Result |
| --- | --- | --- |
| 9 (API 28), Google Play image | Chrome 69 | The reader shows the update message before downloading anything; see below |
| 14 (API 34), large phone | current | Not blocked. PDFs, video, Library, alerts and every tab work |
| 17, phone and tablet sizes | current | As in earlier handoffs |

pdf.js 3.11 needs Chromium 92 or later. The reader checks the WebView version before loading a document.

On an older WebView it shows "This phone's web viewer … is too old to show documents. Update it from Google Play, then open this document again", with the watermark still drawn, and an "Update in Google Play" button. The button opens the Play page of the package that draws WebViews: Chrome on Android 7 to 9, Android System WebView from 10.

On the Android 9 Google Play emulator with `ebd0eb3`:

- The message appeared and the app logged `webview-outdated`. No document was downloaded.
- "Update in Google Play" opened Chrome's page in the Play Store, which offered the update after a Google sign-in.
- The update could not be installed on the emulator: three attempts failed with Play status 6566 because the emulator's network broke off downloads. So a document opening after the update was not seen on Android 9.

## Security

Checked on this source and on the production backend:

- **Emulators and rooted devices.** The production bundle refuses video and PDFs on them.
  - Checked on Android 9 with `ebd0eb3`: no ticket issued, no view used.
  - Checked again on 9 December with the production APK of `ebd0eb3` on Android 14: the owned Library document was refused with "Unsupported device".
- **Screenshots and recordings** of protected screens come out black (FLAG_SECURE).
- **Signed grants.** Every PDF page carries the student's watermark. PDF and video access need a signed, short-lived grant tied to the student and device.
- **Unauthorized requests** were refused on 9 December:
  - opening a Library part without a token: 401;
  - a ticket state probe without a token: 401;
  - the media Worker with no signature: 403 `unsigned`;
  - the media Worker with a forged signature: 403 `bad_signature`.
- **Unowned Library parts** show "NOT ON YOUR ACCOUNT YET" and do not open. The app shows no prices, purchase buttons, wallet or payment links.
- **Revocation of one playback** on production, on 9 December, with the QA account:
  - An administrator stopped playback with `POST sessions/users/:id/revoke-playback`. It revoked the one active ticket and was audited as `ACCESS_REVOKE`.
  - The player stopped within 33 seconds with "You're not allowed to play this video" (`PLAYBACK_DENIED`). About 50 seconds were buffered, so the ticket check stopped it, not an empty buffer.
  - The student stayed signed in, and a new ticket played.
  - The new ticket reused the open play, so no view was deducted.
  - The revocation reason entered by the administrator is shown to the student under the error.
- **Lecture PDFs** are lost within about 10 seconds after access is revoked. This is covered by tests against a real database.
- **Library access** fails closed if the access check does not answer. Teachers and admins keep access.
- **One device and one active session per account** are unchanged.
  - A second device is refused protected content with `DEVICE_CHANGE_PENDING` until an administrator approves it.
  - Clearing the binding in the dashboard revokes the devices, sessions, tickets and push tokens. The next sign-in binds the first device.
- **No development bypass** is in the production bundle. The emulator exemption needs a development bundle.

## Verified on the emulator

Android 14, signed in with the QA account. Development bundles were used, because the production bundle refuses protected content on emulators.

### On 9 December, `ebd0eb3`, with the QA account's own purchase

The QA account was recharged with an EGP 50 card and bought one Library part for EGP 15. The ledger shows the recharge (0 to 50) and the purchase (50 to 35). The balance is 35.

**Library**
- The document was listed in My documents after sign-in.
- It opened with the student's name, ID and time over every page.
- It survived 15 seconds in the background, rotation (landscape and back) and pinch zoom from 1 to 2.5 and back.
- Back returns to My documents.
- On reopening it starts at page 1: the reader does not keep the reading position.

**Alerts and push**
Two messages were sent only to the QA account, through the single-student path, which refuses anything without a student ID. Both reached the account (1 recipient each).
- In-app: the first appeared within 40 seconds, and the badge counted both.
- Tapping an alert opens its screen. Marking it read failed until pull request 23; with the fix, one tap cleared the badge.

**Playback position**
- Normal playback was interrupted by a 38 second network loss at 79 seconds.
- The save queued during the loss reached the server 9 seconds after the network returned.
- The lesson was resumed and watched to a new position, then closed. The server held 110 seconds, and reopening offered "Resume from 1:50" and continued at 110 seconds.
- The older queued save did not overwrite it. The server's progress record is in the dashboard's lesson analytics.

**Playback accounting**
The same lesson is at 2 of 3 views. The second view opened when it was watched again hours after the first, as the approved rules intend; revoking and restarting added none.

### On `ebd0eb3`, earlier

- Every tab, Library browsing, a course page and a course PDF.
- Playback accounting across a ticket renewal and a 60 second background.
- "Resume from 4:38".

### On the pull request branches before they were merged

- Landscape on both sides, with gesture and three-button navigation.
- Registration of a new QA account, and activation with a test code from the website's Open App button.
- Offline list states.

## Before promoting to students

On the internal track build, with a physical phone:

- Video and PDFs play with the production integrity check active, and screenshots and recordings stay black.
- A push notification arrives in the system tray, in the foreground and in the background, and tapping it opens the right screen. The emulator cannot test this: it never asks for a push token, because the app requests one only on a physical device.
- Content activated on the website with a test code appears in the app.
- The QA account's owned Library document opens, and a Math 3 PDF.
- The first page of a 10 to 26 MB PDF on a typical mobile connection.
- A lesson resumes at its last position after closing the app.
- An Android phone with an outdated WebView, if one is available.

Also worth checking: a real tablet. Only screen sizes were simulated.

On iOS, separately: the shared code has only been tested automatically. No iOS build was made or run.

## Not verified

- **Push to a device:** token registration, system-tray delivery and tap navigation from the tray. The emulator does not request a token.
- **The media Worker refusing segments of a revoked ticket.** The player stopped through the ticket check, and the Worker refuses unsigned and forged requests, but a segment request with the revoked ticket's signature was not sent.
- **Cloudflare Workers Paid plan status.** Media delivery worked throughout, but the plan was not visible without a Cloudflare sign-in.
- **A PDF opening on Android 9** after the WebView update (see "Android versions").

## Known issues

- React Native's renderer crashed once (`MountingCoordinator::pullTransaction`, SIGSEGV) on the first load of a development build. It has not been seen in a production bundle. After release, look for this signature in Play Console, Android vitals.
- The first page of a 10 to 26 MB PDF takes 15 to 25 seconds on the emulator. The download is most of it.
- The PDF reader reopens at page 1, after closing it or after its renderer crashes.
- A network loss of about 15 seconds stops video playback even with buffered video, and the player does not retry by itself when the network returns. The student taps Reload, and it resumes at the saved position.
- A lesson's "Resume from" button can show an older time than the server holds after an offline save is replayed. The resume prompt uses the server's value.
- An open Alerts list does not show a new alert until it is refreshed.
- The backend drops `/library` and `/wallet` routes from notifications, so such an alert opens nothing.

## QA resources to keep

Keep these until the release is promoted. Do not delete or deactivate the account.

- The dedicated QA student, phone `01000000771`, account ID `cmxecfyy405qpfn01w7u8tltg`.
- Its owned Library part "Manufacture, Revision Mid term".
- Its wallet balance of EGP 35.
- Its three courses, with "خصة 2 تفاضل" in Math 1 (B) at 2 of 3 views.
