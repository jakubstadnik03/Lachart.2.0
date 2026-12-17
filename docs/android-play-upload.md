# Android: build and upload to Google Play

`client/scripts/play-upload.mjs` uploads a signed AAB to a Play testing track
through the Google Play Developer API. It has no npm dependencies.

## One-time setup: service account

1. **Google Cloud Console** (console.cloud.google.com). Use the project the
   Google sign-in client already lives in (`962857277252`) or a new one.
   - APIs & Services → Library → **Google Play Android Developer API** → Enable.
   - IAM & Admin → Service accounts → **Create service account**
     (for example `play-upload`). It needs no Cloud roles.
   - Open it → Keys → Add key → **JSON**. A file downloads.
2. Move that file to
   `~/Documents/LaChart/android-signing/play-service-account.json`, next to the
   upload keystore and outside the repository. Never commit it.
   ```bash
   mv ~/Downloads/<downloaded-key>.json ~/Documents/LaChart/android-signing/play-service-account.json && chmod 600 ~/Documents/LaChart/android-signing/play-service-account.json
   ```
3. **Play Console** → Users and permissions → **Invite new users**. Use the
   service account's email (`…@….iam.gserviceaccount.com`). Under App
   permissions add LaChart and tick at least *View app information* and
   *Release apps to testing tracks*. Send the invite. The service account
   needs no acceptance step.
4. Check the access:
   ```bash
   cd client && npm run play:check
   ```
   It lists every track and its releases. New permissions can take a few
   minutes to apply.

## Each release

1. Raise `versionCode` (by 1) and set `versionName` to the iOS version in
   `client/android/app/build.gradle`.
2. Build the bundle. The repo is in iCloud Drive, which evicts `node_modules`
   files, so build from a copy outside `~/Documents` when the normal build
   throws errors that make no sense:
   ```bash
   cd client && CI=false npm run build && npx cap sync android && cd android && JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ./gradlew bundleRelease
   ```
3. Upload to the internal track:
   ```bash
   cd client && node scripts/play-upload.mjs android/app/build/outputs/bundle/release/app-release.aab --track internal --notes "What changed"
   ```
   If the app has never been published, Play accepts only draft releases.
   Run it again with `--status draft` and roll the release out in Play Console.

## Testers

The API cannot add single email addresses to the internal track's tester
list. Two options:

- Add the person's Google account in Play Console → Testing → Internal
  testing → Testers (email list), or
- Create a Google Group (for example `lachart-testers@googlegroups.com`),
  add people to it, and set it once:
  ```bash
  cd client && node scripts/play-upload.mjs --track internal --testers-group lachart-testers@googlegroups.com
  ```
  New testers then only need adding to the group.

Testers open the opt-in link from Play Console (Internal testing → Testers →
Copy link) with the same Google account.
