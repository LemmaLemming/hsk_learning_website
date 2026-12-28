# HSK Learner for Android · 1.0.2 (6)

The Play package is `com.hsklearner.app`. The Android source namespace is `app.hskflashcards.mobile`. Keep both stable. This update uses Capacitor 8, JDK 21, Android SDK 36 and a minimum Android API level of 24. The Android WebView loads bundled assets from `https://localhost`. The existing guest database is `hsk-offline-v1`.

## Build locally

Use the npm lockfile in `frontend`. Set up `.env.local` from `.env.example` and place the existing Firebase Android registration for this Play package at `android/app/google-services.json`. Check the Play app signing fingerprints against the Android OAuth registrations. Keep the Firebase client configuration, signing properties and upload key outside version control. Set `JAVA_HOME` and `ANDROID_HOME` to the local JDK and Android SDK.

From the repository root on macOS, run the following for debug testing.

```sh
source "$HOME/.nvm/nvm.sh"
nvm use default
command -v node
command -v npm
cd frontend
npm ci
npm test
VITE_ADS_MODE=test npm run build
npx --no-install cap sync android
(cd android && ./gradlew :app:assembleDebug)
```

To build the Play bundle, set `HSK_ANDROID_SIGNING_PROPERTIES` to the absolute path of the private upload-key properties file. The file supplies `storeFile`, `keyAlias`, `storePassword` and `keyPassword`. The release task requires this configuration. Launch from `frontend` with the production Firebase settings and emulator mode off.

```sh
VITE_ADS_MODE=live npm run build
TEST_BUILD=1 npm run e2e
npx --no-install cap sync android
(cd android && ./gradlew :app:bundleRelease)
jarsigner -verify android/app/build/outputs/bundle/release/app-release.aab
```

Always pass the target platform to Capacitor. The Android and iOS stores use different IDs. The web build controls the banner mode. Sync again after each rebuild. See [iOS release checks](IOS_RELEASE.md) for the shared study scenarios and local Firebase emulator tests.

## Checks before uploading

- Validate the Android App Bundle using bundletool. Check the package, version code, signing certificate, supported SDK levels and 16 KB page alignment.
- Compare the bundled `base/assets/public` files with `dist`. Verify the 10,057 vocabulary references and the dashboard with one progress card per set.
- Confirm the Android footer banner ID and consent flags. Keep test ads in debug builds. Confirm the banner disappears when the viewport is 500 CSS pixels tall or less and normal availability checks resume in portrait. Test Google sign-in with and without a device account, Apple sign-in, cancellation and guest study.
- Verify that Back closes open dialogs and steps through set creation. Try repeated Learnt and Skip grades. Reopen after an update and confirm saved progress, display preferences and deletion by set ID.
- In Play Console, review the production bundle, regions and rollout. Confirm the publishing overview includes only the intended change before sending it for review.

## Verification for version codes 5 and 6

On an Android 16 emulator, the version code 5 test APK retained guest sets and grades across an install over the previous test build. Canceling deletion kept both sets. Confirming removed only the selected set. A test banner appeared in portrait, disappeared in landscape at a viewport height of 308 CSS pixels and returned in portrait. The Back key and edge gesture dismissed Settings. This exercise used synthetic guest data and test ads.

Version code 6 removes the advertising ID permissions added by SDKs. Its web assets are unchanged from code 5. Verify that neither `com.google.android.gms.permission.AD_ID` nor `android.permission.ACCESS_ADSERVICES_AD_ID` appears in the signed bundle manifest. Retain the existing non-personalized request and under-age-of-consent settings.

The signed production bundle passed bundletool and signature checks. Its web assets matched the production build and included the dashboard and short-screen banner changes. The Play signing fingerprints matched the Firebase Android OAuth registrations. Successful sign-in with a real provider account and live ad delivery remain separate device checks.
