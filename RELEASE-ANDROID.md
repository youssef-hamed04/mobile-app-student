# Shipping the Android build

**[ANDROID-RELEASE-HANDOFF.md](ANDROID-RELEASE-HANDOFF.md)** has the commit to
build, the production configuration, the version code and the checks before
uploading. Follow that file.

The app is already on Google Play as `com.studentcenter.app`. The EAS project and
the upload key exist, so do not run `eas init` and do not create a new key. Play
rejects an update signed with a different upload key.

## Keep a backup of the upload key

```bash
npx eas-cli credentials
```

Store the backup outside the repository.

## Uploading

Either upload the `.aab` by hand in the Play Console, or use automatic
submission:

1. Create a service account with release permission for this app in Play Console.
2. Put its JSON key at `credentials/play-service-account.json`.
   That folder is gitignored; the key is a password to your store listing.
3. `npx eas-cli submit --profile production --platform android`

`eas.json` sends it to the **internal** track as a **draft**, so nothing reaches
students until you promote it yourself.

## Play forms

- **Privacy policy.** `PRIVACY.md` is the text behind the public page.
- **Data safety form.** `DATA-SAFETY.md` has the answers.

Check both against the live listing when a release changes what the app collects.
