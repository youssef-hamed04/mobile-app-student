# Student Center — iOS App Store handover

For the developer who will build, sign and submit the iOS app with **their own
Apple Developer account**. Everything that does not need an Apple account has
been done and verified. Everything that does is listed here, in order.

> No passwords, tokens, private keys or student credentials appear in this
> document or in the repository. You will be given what you need separately.

---

## 1. Repository

https://github.com/youssef-hamed04/mobile-app-student

## 2. Release commit

### URGENT release: iOS 1.0.5 (server address, 29 December 2026)

Build from the tag **`ios-release-1.0.5`**. Every published iOS version is
down in Egypt: the server address compiled into it stopped answering there.
1.0.5 is 1.0.4 with a reachable address. No screen, permission, privacy
answer, screenshot or native module changes.

- API: `https://student-center-api.startuppp3.workers.dev/api/v1` (already in
  `eas.json`). If your Expo project or Xcode scheme sets
  `EXPO_PUBLIC_API_URL` itself, change it there too: it wins.
- **Bundle ID: `com.studentcenter.app.dev`.** This is the id of the live
  "Student Center LMS" app and Apple does not allow changing it. The
  production profile now produces it; it no longer needs the development
  variant. Where a section below says `com.studentcenter.app`, this wins.
- Build with `eas build -p ios --profile production`. In Xcode, first run
  `npx expo prebuild -p ios --clean` with every variable of the `production`
  profile in `eas.json` exported.
- Check before upload: `CFBundleShortVersionString` 1.0.5, the bundle ID
  above, and in `Expo.plist` `EXUpdatesRequestHeaders` =
  `expo-channel-name: production`. That channel was missing from earlier
  builds, which is why they could not be repaired remotely.
- On a real iPhone in Egypt with no VPN: sign in, open a course, play a
  lesson, reopen the app after 20 minutes. Update over 1.0.4 once and confirm
  the student is still signed in.
- App Review: request an **expedited review**
  (https://developer.apple.com/contact/app-store/?topic=expedite), reason
  "critical bug fix: the app cannot reach its server in Egypt". Release to
  everyone at once, not phased.

What's New (en): Fixes a problem that stopped the app from connecting.
What's New (ar): إصلاح مشكلة كانت تمنع التطبيق من الاتصال.

### Previous release: iOS 1.0.4 (iPhone, iPad, Apple silicon Mac)

Build from the tag **`ios-release-1.0.4`** on `main` (its commit is given in
the release message and by `git rev-parse ios-release-1.0.4^{commit}`). 1.0.3
is on the App Store, so this release is **1.0.4**; it is set in
`app.config.ts` as `ios.version` (Android keeps the root `version`, 1.0.0).

What changed since 1.0.3:

1. **Native iPad.** `ios.supportsTablet: true`, so the build declares
   `TARGETED_DEVICE_FAMILY = "1,2"` with all four iPad orientations and
   multitasking (`UIRequiresFullScreen` false). Up to 1.0.3 the app was
   iPhone-only, so iPadOS showed it in a centred iPhone-sized window, and the
   fullscreen player stayed inside that window. Now every screen follows the
   iPad's window, content is kept to a centred reading column of at most
   840 pt on iPad (phones unchanged), and the player's fullscreen fills the
   window even where iPadOS refuses an orientation lock (Split View, Slide
   Over, Stage Manager, Mac).
2. **Apple silicon Mac playback.** 1.0.3 called every Mac "jailbroken"
   because macOS ships `/bin/bash` and `/usr/sbin/sshd`, which the jailbreak
   file list looks for, so no protected lesson played on a Mac. On a Mac the
   file list is now skipped; every other check is unchanged (sandbox-escape
   probe, debugger, simulator, recording and external-display blocking, device
   binding, play limits). On a Mac the app now runs as the iPad app.
3. The app reports its iOS version (1.0.4) to the server and in Settings.

**App Store Connect for 1.0.4:** add **iPad screenshots** (13-inch iPad
display) to the version page; iPad support cannot be removed in a later
release. Leave "iPhone and iPad Apps on Apple Silicon Macs" **on** to keep
Mac availability (turn it off to withdraw Macs). No signing, provisioning or
capability change: same bundle ID, same team.

Build exactly as in section 14 (`eas build -p ios --profile production`).
`production` is the only iOS store profile; it sets `APP_VARIANT=production`
and `EXPO_PUBLIC_ENV=production`. **Never ship a build from another profile
or without those variables**: 1.0.2 (build 3) was a development-variant build
("EduPlatformDev"), which switches off the device-integrity gate for every
iPhone.

Sections below that say "1.0.0" or "iPhone only" describe the first release;
where they disagree with this section, this section wins.

### First release (history)

The first release was built from **`ios-handover-1.0.0-iphone-r3`**
(`d529855`, 1.0.0, iPhone only). **Do not build it or any older tag** for the
next release. Published tags are never moved, so they stay, superseded:

| Tag | Commit | Why not |
|---|---|---|
| `ios-handover-1.0.0-iphone-r3` | `d529855` | first release (1.0.0): iPhone only, and lacks the 1.0.4 fixes |
| `ios-handover-1.0.0-iphone-r2` | `e1219de` | predates PR #7 (the Arabic iOS permission string's file layout, which also fixed the Android release build); `-r3` is the verified release |
| `ios-handover-1.0.0-iphone` | `53244bc` | lacks the shared video player fix (PR #6: ticket-rotation hot swap, overlapping heartbeats, rebuffer handling) |
| `ios-handover-1.0.0` | `b109bd0` | also still declares iPad support |

Between `ios-handover-1.0.0-iphone` and `-r3` only `src/features/video/*`,
`assets/locales/ios/ar.json` (the same Arabic text, now under an `ios` key, so
`ar.lproj/InfoPlist.strings` is unchanged) and their tests changed; the iOS
configuration, native code and dependencies are identical, and the version
stays **1.0.0**.

`main` may later carry **documentation-only** commits. They change no app code,
so the tag remains the source to build; read the documents from `main`.

## Public URLs (verified live, no sign-in)

| Use in App Store Connect | URL |
|---|---|
| Privacy Policy URL | https://student-dashoard.vercel.app/privacy (Arabic: `?lang=ar`) |
| Support URL | https://student-dashoard.vercel.app/contact (Arabic: `?lang=ar`) |
| Account deletion (reference) | https://student-dashoard.vercel.app/account-deletion |
| Terms | https://student-dashoard.vercel.app/terms |

The domain is spelled `dashoard` — copy it exactly. Since 11 November 2026 these
pages describe the iOS app as it is: no prices, purchases, codes or wallet in the
app; codes and wallet exist on the student website only. The privacy URL is also
the value of `EXPO_PUBLIC_PRIVACY_POLICY_URL` built into the app.

## 3. Clone

```bash
git clone https://github.com/youssef-hamed04/mobile-app-student.git
cd mobile-app-student
git checkout ios-release-1.0.4
git rev-parse HEAD   # must equal: git rev-parse ios-release-1.0.4^{commit}
```

The checkout is a detached HEAD on the tag; that is expected.

There are no submodules and no files outside the repository are needed to
build for iOS.

## 4. Tooling

| Tool | Version |
|---|---|
| Node.js | 20 or newer (`package.json` engines); verified with **Node 24.12** |
| npm | lockfile v3; verified with **npm 11.6** |
| EAS CLI | **16 or newer** (`eas.json`); verified with 27.7.2 — `npm i -g eas-cli` or `npx eas-cli@latest` |
| Expo SDK | 57 (React Native 0.86.3, New Architecture only) — do not upgrade for this release |
| Xcode | only if you build locally; EAS builds use Expo's macOS image for SDK 57 |

## 5. Install

```bash
npm ci
npx tsc --noEmit
npx jest --ci
```

Expected for 1.0.4: typecheck clean, **742 tests passing** (the same under
`npx jest --ci -c jest.android.config.js`), and `npx eslint . --ext .ts,.tsx`
with no problems. `npx expo install --check` lists patch-level updates within SDK 57;
they were reviewed and deliberately not applied so iOS ships the same
dependency set as the tested Android build.

## 6. Environment variables

Store builds do **not** read `.env` files. They come from two places:

**a) `eas.json` → `build.production.env` (committed, public):**
`APP_VARIANT=production`, `EXPO_PUBLIC_ENV=production`,
`EXPO_PUBLIC_API_URL` (the production API), `EXPO_PUBLIC_USE_MOCKS=false`,
`EXPO_PUBLIC_ENABLE_LIBRARY=true` and the four commercial flags `=false`.
The commercial features are also forced off in code
(`src/config/release-features.ts`), whatever any variable says.

**b) The EAS project's "production" environment (set by the owner):**

| Name | Used for |
|---|---|
| `EAS_PROJECT_ID` | Expo project id (public) |
| `EXPO_PUBLIC_API_URL` | production API (also in `eas.json`) |
| `EXPO_PUBLIC_SUPPORT_PHONE`, `EXPO_PUBLIC_SUPPORT_WHATSAPP`, `EXPO_PUBLIC_SUPPORT_EMAIL` | contact buttons (password help, support) |
| `EXPO_PUBLIC_PRIVACY_POLICY_URL`, `EXPO_PUBLIC_TERMS_URL`, `EXPO_PUBLIC_ACCOUNT_DELETION_URL` | About screen and account deletion |
| `GOOGLE_SERVICES_JSON` (secret file) | **Android only** — iOS does not use Firebase |

`app.config.ts` refuses a production build on the EAS worker if the API URL
is missing, not `https`, local or a placeholder, if mocks are on, or if any
support contact or legal URL is missing or a placeholder. A refused build
prints exactly which value is wrong.

## 7. Expo / EAS project ownership — decide this first

The app is the EAS project **`@startuppp3/edu-platform-mobile`** (id
`f5f88e33-01f3-4049-ae16-6c3cd5221f57`, owned by the owner's Expo account).
Three things depend on building **inside this project**:

1. **Push notifications.** The app registers an Expo push token for this
   project id and the backend sends through Expo's push service. Tokens from
   a different project would not be delivered by the current backend set-up.
2. **The production environment variables** in section 6b live here.
3. **OTA updates** (`expo-updates`, channel `production`, runtime = app
   version) and the **remote build number** (`appVersionSource: remote`).

**Recommended:** the owner gives you access to this project — Expo personal
accounts cannot add members, so the owner either moves the project into an
Expo organization they own (the account already has one) and invites you,
or runs the build step themselves once your Apple credentials are stored on
the project. Your Apple credentials are stored on the Expo project, not in
the repository.

**Not recommended:** building under your own Expo account. You would set
`EAS_PROJECT_ID` to your project, recreate every variable in 6b, and the
backend's push delivery and the OTA channel would then point at two
different projects for Android and iOS.

## 8. Apple Developer account

- A paid Apple Developer Program membership. An **organization** membership
  is strongly advised for an education business (it shows the company as the
  seller and is what App Review expects for a service with accounts).
- Your role must allow creating identifiers, certificates and App Store
  Connect apps (Account Holder or Admin; App Manager for App Store Connect).
- The latest Program License Agreement accepted. The app is free with no
  in-app purchase, so the Paid Apps agreement is not needed.

## 9. Apple team selection

`eas build` / `eas credentials` sign in to Apple with your Apple ID and ask
which team to use. **No Team ID is hard-coded anywhere** in this repository;
the generated Xcode project has no `DEVELOPMENT_TEAM`. Pick your team there.

## 10. Bundle identifier

| Variant | iOS bundle id |
|---|---|
| production | **`com.studentcenter.app`** |
| staging / development | `com.studentcenter.app.stg` / `.dev` (not needed for the store) |

The same id is the **Android package** of the app already prepared for Google
Play — do not change it for Android. It is not used by any live App Store app
(public lookup, 11 November 2026), but only your Apple account can confirm it
is free to register. If Apple refuses it because another team owns it:

1. Agree a new iOS id with the owner (for example `com.<company>.studentcenter`).
2. In `app.config.ts`, give iOS its own map instead of `BUNDLE_ID[VARIANT]`
   (keep `android.package` unchanged) and update the identity test in
   `__tests__/release-features.test.ts`.
3. Nothing else references the iOS id: there are no associated domains,
   no App Groups, no iOS Firebase app and no keychain sharing.

## 11. Signing certificate and provisioning profile

Let EAS manage them:

```bash
npx eas-cli@latest credentials -p ios
```

Choose the **production** build profile, sign in to Apple, then let EAS create
(or reuse) an **Apple Distribution certificate** and an **App Store
provisioning profile** for `com.studentcenter.app`. EAS registers the bundle id
and enables the **Push Notifications** capability. If you prefer to bring
your own `.p12` and `.mobileprovision`, upload them through the same menu —
never commit them (`.gitignore` already blocks `*.p12`, `*.mobileprovision`,
`*.p8`, `credentials/`).

## 12. Push notifications (APNs)

- In `eas credentials -p ios`, add an **APNs key** (`.p8`, "Push Notifications:
  Manage your Apple Push Notifications Key"). Expo's push service uses it to
  deliver to iOS devices for this project.
- The generated entitlements contain `aps-environment = development`; App
  Store builds take the production value from the App Store provisioning
  profile. Confirm it in the IPA (section 15).
- The app asks for notification permission only when the student opts in
  (Notifications tab or Settings), never at launch.
- Background mode `remote-notification` is declared; no silent pushes are used.

## 13. Firebase

**Not required for iOS.** There is no `GoogleService-Info.plist` and no iOS
Firebase app. Firebase (`google-services.json`) is used for Android only.

## 14. Build

Compile check without signing (optional, no Apple account needed):

```bash
npx eas-cli@latest build -p ios --profile production:ios-simulator
```

Store build:

```bash
npx eas-cli@latest build -p ios --profile production
```

- iOS version **1.0.4** (`ios.version` in `app.config.ts`; the root `version`
  1.0.0 is Android's). The **build number is remote** and auto-incremented
  by EAS (`appVersionSource: remote`). If you build in your own Expo project
  or with Xcode, use any build number not yet uploaded for 1.0.4. Ignore the
  `ios.buildNumber: '1'` in `app.config.ts` (EAS warns about it).
- Minimum iOS **16.4**. Devices: **iPhone and iPad** (`supportsTablet: true`,
  generated `TARGETED_DEVICE_FAMILY = "1,2"`) — see section 23. Apple
  silicon Macs run the iPad app.
- Do not run `expo prebuild` and commit an `ios/` folder: the project is
  managed, and `/ios` is ignored on purpose.

## 15. IPA verification

Download the `.ipa` from the EAS build page, unzip it, then on a Mac:

```bash
unzip -q StudentCenter.ipa -d ipa
plutil -p ipa/Payload/*.app/Info.plist | grep -E 'CFBundleIdentifier|CFBundleShortVersionString|CFBundleVersion|CFBundleDisplayName|ITSAppUsesNonExemptEncryption|NSPhotoLibraryUsageDescription|NSCamera|NSMicrophone|NSFaceID|NSAllowsArbitraryLoads'
codesign -d --entitlements :- ipa/Payload/*.app | grep -A1 aps-environment
ls ipa/Payload/*.app/PrivacyInfo.xcprivacy ipa/Payload/*.app/ar.lproj
```

Expected: `com.studentcenter.app`, `1.0.4`, your build number, display name
**Student Center**, `ITSAppUsesNonExemptEncryption = false`, the photo-library
string only (no camera, microphone or Face ID strings), no arbitrary loads,
`aps-environment = production`, a privacy manifest, and Arabic strings.

## 16. TestFlight

```bash
npx eas-cli@latest submit -p ios --profile production --latest
```

`eas.json` has an empty `submit.production.ios` block, so the CLI asks for the
App Store Connect app; add `"ascAppId": "<your app's Apple ID>"` there (it is
not a secret) to make it non-interactive. Transporter also works. Then add
internal testers in TestFlight and run the device checklist in section 21
before any review submission.

## 17. App Store Connect app record

Create the app with: platform iOS, name (see `APP-STORE-LISTING-DRAFT.md`;
names are unique across the store, so have an alternative), primary language,
bundle id `com.studentcenter.app`, and an SKU of your choice. Price **free**,
no in-app purchases. Category: **Education**. Choose the storefronts the owner
wants (the service targets Egypt).

## 18. App privacy and encryption

- **Encryption:** `ITSAppUsesNonExemptEncryption = false` (standard HTTPS/TLS
  only). App Store Connect will not ask export questions for each build.
- **App Privacy** (nutrition labels): a draft mapping from the app's real data
  collection is in `APP-STORE-LISTING-DRAFT.md`. The owner must confirm it.
  Nothing is used for tracking; there is no advertising identifier.
- **Privacy policy URL:** https://student-dashoard.vercel.app/privacy (verified
  live; it matches the iOS app since 11 November 2026). **Support URL:**
  https://student-dashoard.vercel.app/contact.

## 19. Review account

App Review needs a working sign-in (guideline 2.1). The administration prepares
it following **[APP-REVIEW-ACCOUNT.md](APP-REVIEW-ACCOUNT.md)**: a dedicated
student account with representative content granted without any payment step,
**no bound device at submission time** (the reviewer's first device is bound
automatically; a second one waits for approval), and someone ready to approve a
second device during the review. Do not sign in to the review account on your
own phone. The production API must be up during review. Credentials go only
into App Store Connect → App Review Information.

## 20. Submission

1. TestFlight build passes the section 21 checks.
2. Fill the version page: screenshots in the iPhone size App Store Connect
   requires **and the 13-inch iPad size** (the app supports iPad from
   1.0.4), description,
   keywords, support URL, privacy URL, age rating, App Privacy, review
   information.
3. Select the build and submit for review. Release manually unless the owner
   asks otherwise.

## 21. Checks that need a real iPhone, iPad and Mac

Not verifiable without hardware; do them on a TestFlight build:

1. **FairPlay playback (Gumlet):** a normal lesson video plays. The production
   assets carry FairPlay keys and Gumlet's FairPlay certificate is DER, but the
   licence exchange itself has never been exercised on a device.
2. **Mobile HLS playback** on a video that has a mobile rendition, and
   seamless continuation past several ticket rotations (about every 4 minutes):
   no pause, no jump to 0:00, controls responsive, pause held across a
   rotation. The rotation hand-over was fixed in PR #6 and verified for 45+
   minutes on an Android emulator; it is shared code but has not run on iOS.
3. **Screen protection:** take a screenshot and a Control Center recording
   while a video and while a PDF is open — the protected area should come out
   blank (secure-surface hosting was fixed for the New Architecture in this
   release and is compiled, but never observed on hardware). Mirroring/
   recording must raise the full-screen shield.
4. **Touches inside protected views:** player controls, seeking, speed sheet,
   and PDF scrolling/zoom all respond.
5. Course attachment PDFs open (this viewer was blank on iOS before this
   release) and library documents open; a 100+ page PDF on an older iPhone.
6. Fullscreen and rotation on iPhone.
7. Push notification received and tapping it opens the right screen.
8. Arabic: right-to-left layout after the language switch, the Arabic photo
   permission prompt, and the "Protected content" app-switcher overlay text.
9. Account deletion request, sign-out, and "Cancel deletion" from the login screen.
10. Pending-device behaviour on a second device.
11. **iPad (1.0.4):** the app fills the screen (no centred iPhone window) in
    portrait and landscape; lists sit in a centred column; Split View at 1/3,
    1/2 and 2/3, Slide Over and Stage Manager resize correctly; the keyboard
    does not cover login and search fields.
12. **iPad player:** fullscreen enter/exit in portrait and landscape fills the
    whole display with the picture letterboxed, not cropped; rotate during
    playback; in Split View the fullscreen button still switches to the
    full-window layout; controls, seeking, quality, speed and the watermark
    all work; a screenshot and a recording are blanked or shielded as on
    iPhone.
13. **Apple silicon Mac (1.0.4):** a protected lesson plays (1.0.3 refused
    every Mac). Then check what macOS does: a screenshot (Shift-Command-3/4)
    and a QuickTime or Shift-Command-5 recording of a playing lesson — is the
    picture blank, and does the app detect the recording? Connect an external
    display — is it blocked? Report the result to the owner; it decides
    whether Macs stay available.
14. **Jailbroken iPhone, if one is available:** still refused with the
    integrity message (the Mac change must not reach iPhones).

## 22. Common problems, versioning and rollback

| Symptom | Cause / fix |
|---|---|
| `Production build refused — …` in the EAS log | an EAS production variable is missing or a placeholder (section 6) |
| Bundle id not available | section 10 |
| Push token request fails / no pushes | APNs key not added to the Expo project, or building under another project (sections 7, 12) |
| `aps-environment` is `development` in the IPA | built with a development/ad-hoc profile — use the App Store profile |
| Rejected under 3.1.1 / 3.1.3 (purchases outside the app) | section 24 — do not add links or purchase wording; the response is an owner decision |
| Rejected under 4.2 (minimum functionality) | point to native protected playback, watch progress and "continue watching", push notifications, the protected PDF reader, Arabic/English with RTL |
| iPad shows a centred iPhone-sized window | built from a 1.0.0-era tag (`supportsTablet: false`) — build `ios-release-1.0.4` (section 2) |
| "Protected lessons can't be played on rooted, jailbroken or emulated devices" on every Mac | built before 1.0.4 — build `ios-release-1.0.4` (section 2) |
| Version rejected by App Store Connect as not higher than 1.0.3 | `ios.version` changed or an old tag built — 1.0.4 is set in `app.config.ts` |
| Video stops or restarts after a few minutes | built from `ios-handover-1.0.0-iphone` or older, which lack the PR #6 player fix — build `ios-release-1.0.4` (section 2) |

- **Versioning:** the iOS marketing version is `ios.version` in
  `app.config.ts` (1.0.4 now); the root `version` is Android's (1.0.0). Build
  numbers come from EAS. A new iOS store version means bumping `ios.version`,
  which also moves the iOS OTA runtime.
- **OTA updates:** the iOS build follows the `production` channel with
  runtime `appVersion`, so 1.0.4 has runtime `1.0.4`. An update published to
  that channel for runtime 1.0.4 reaches installed 1.0.4 apps — coordinate with the owner before
  publishing anything.
- **Rollback:** App Store releases cannot be pulled back to an older binary.
  Use phased release, keep the previous build in TestFlight, fix forward with a
  new build, or (JS-only problems) publish a corrective OTA update to the
  `production` channel for the same runtime.

## 23. Devices: iPhone, iPad and Apple silicon Mac from 1.0.4 (owner decision, 17 December 2026)

1.0.0 to 1.0.3 were **iPhone only** (`supportsTablet: false`,
`TARGETED_DEVICE_FAMILY = 1`), so iPads ran them in the centred iPhone-sized
compatibility window. From **1.0.4** the app is a native iPad app as well:

- `ios.supportsTablet: true`; the generated project has
  `TARGETED_DEVICE_FAMILY = "1,2"`, all four iPad orientations, and
  `UIRequiresFullScreen` false, so Split View, Slide Over and Stage Manager
  apply. Adding the iPad family cannot be undone in a later release.
- Screens fill the iPad window; list and text content sit in a centred column
  of at most 840 pt (`src/hooks/use-readable-width.ts`). Phones and Android
  are unchanged.
- The protected player fills the whole window in fullscreen and in landscape,
  with the picture letterboxed (`contentFit="contain"`), never cropped.
  Where iPadOS refuses the orientation lock (multitasking, Mac), fullscreen
  still switches to the full-window layout.
- **Apple silicon Mac:** the Mac runs the iPad app. Availability is the App
  Store Connect setting "iPhone and iPad Apps on Apple Silicon Macs".
  Protection on a Mac is weaker than on an iPhone or iPad: test whether macOS
  screenshots and screen recordings are blanked by the secure surface and
  detected (section 21), and decide on Mac availability from that result.
- Needs iPad screenshots on the version page (section 20) and the section 21
  checks on a real iPad and a real Mac.

## 24. Unresolved App Store policy risk — purchases made outside the app (3.1.1 / 3.1.3)

**Approval is not guaranteed.** The app unlocks nothing itself: it shows
courses and documents that the account received from the administration or
bought on the website. Apple's rules, as published (re-read them before
replying to App Review — <https://developer.apple.com/app-store/review/guidelines/>):

- **3.1.1** — unlocking features or content *within* the app (premium content
  included) must use in-app purchase, and apps may not use their own unlock
  mechanisms such as license keys or codes. The iOS app has no code entry and
  no unlock flow; whether App Review treats showing website-bought access as
  "unlocking" is the open question.
- **3.1.3** — the categories allowed to rely on purchases made elsewhere:
  - **(a) Reader apps** cover previously purchased magazines, newspapers, books,
    audio, music and video. Recorded lectures are video, but Apple's list does
    not name courses or education, so eligibility is a judgement App Review
    makes.
  - **(b) Multiplatform services** may give access to content bought on the
    website **only if the same items are also offered as in-app purchases**.
    They are not today.
  - **(c) Enterprise services** cover apps sold only to organizations for their
    employees or students; single-user consumer sales must use IAP. Student
    Center sells to individual students, so this does not apply as things stand.
  - All of 3.1.3 forbids encouraging, inside the app, purchase methods other than
    IAP (except on the US storefront). The app complies: no prices, no buy
    buttons, no codes, no links or wording pointing to the website for purchase,
    and the public pages linked from the app describe codes and wallet as website
    features without calls to action.

**What has been done:** consumption-only app; review notes that state the model
plainly (`APP-STORE-LISTING-DRAFT.md`); privacy, terms and support pages aligned.

**If App Review rejects under 3.1.1 / 3.1.3**, do not add links, prices or
purchase wording to get through. The options are owner decisions: argue the
reader-app case (recorded video, no purchase in the app) in Resolution Center;
offer course access as in-app purchases as well (3.1.3(b)); or sell through
institutions (3.1.3(c)).

## What cannot happen until your Apple account is connected

Bundle id registration, distribution certificate, provisioning profile, APNs
key, the signed `.ipa`, TestFlight, the App Store Connect record, App Privacy,
review submission — and every hardware check in section 21.
