# HSK Learner for iOS · 1.0.2 (11)

This branch prepares the update from [HSK Learner 1.0.1](https://apps.apple.com/hk/app/hsk-learner/id6812160728) to 1.0.2. It retains the bundle identifier `app.hskflashcards.mobile`, the Apple sign-in entitlement and the existing Firebase project. The release process is independent of web hosting.

This branch adds a Capacitor iOS project with Swift Package Manager to the existing web app. Use the same Firebase project, bundle ID and WebKit origin for upgrades.

## App Store update text

Each set now appears once on the dashboard, with progress, Study and Delete together. Answers stay hidden when you move to the next flashcard. Marking a word as learnt or skipped again now keeps your progress accurate. We also fixed issues with selecting individual words, moving between daily decks and syncing progress across devices.

## What changed

| Reproduction | Expected result in 1.0.2 |
| --- | --- |
| Create a set and return to the dashboard. | One card shows the set, progress, dates, Study and Delete. The most recently used sets come first. Deletion requires confirmation and affects only the selected ID, even with identical names. |
| Rotate a phone to a short landscape view during study. | The banner and its spacer disappear. Returning to a taller view restores the usual consent and availability checks. |
| Flip a card, then tap Next or Previous while it rotates. | The incoming card starts with its selected front fields. The answer element is created only after a flip. |
| In Learnt, mark a learnt word Learnt again. In Skipped, skip a skipped word again. | Each word counts once toward the current review. Completing the review offers Redo and a way back. The saved label, count and ordering stay unchanged. |
| Mark a daily word Not Learnt or Skip. | Not Learnt sends that word to the back. Skip fills the vacancy from a later day if one is available. Restored words go to the end. |
| Finish an Unlearned practice page, then Redo. | Only that page's completed words return to Unlearned. Skipped words stay skipped. Ordinary review and daily Redo preserve saved grades. |
| Browse a level, choose individual words and continue without checking the full level. | A nonempty selection can proceed. Adding more words excludes existing references and keeps previous grades. |
| Switch filters, browse a list, change the split or reorder a filtered page. | Only daily study changes the daily bookmark. Removing a split is explicit. Reordering moves just the visible slots. |
| Study offline, reload and reconnect after another session graded a different word. | Local edits persist by user and set. A transaction applies changes to the latest set. Independent grades and additions survive. A changed local grade wins a same-word conflict. A deleted set stays deleted. |

Word identity uses the HSK level and vocabulary ID together. On duplicate entries, the first position is kept and Learnt takes priority over Skipped, then Unlearned. Unavailable vocabulary references remain stored. All 10,057 entries match the bundled data across HSK 1–7. The HSK 4 entry for 辣 keeps ID 1417 and displays the modern form first.

Guest study retains the original WebKit origin `capacitor://localhost` and database `hsk-offline-v1`. A guest session must be active to begin an import. A partially transferred set stays on the device for retry by the same account. A legacy name longer than 100 Unicode characters is shortened to 99 plus an ellipsis on import. The original name stays intact until that set transfers successfully. Signing out leaves unimported guest data on that device.

## Verification record

- **iOS archive** · Xcode 26.6 archived version 1.0.2 (11) for a generic iOS device. Strict signature verification and the release checks passed, including the Apple sign-in entitlement, Firebase clients, Google callback and compiled assets.
- **iPhone** · Reproduced the answer flash, blocked individual selection and empty review after repeating Learnt and Skip on the installed release. Removed the temporary test set and verified the original progress counts were unchanged.
- **iOS 26.5 simulator, iPhone 15 Pro Max, prior to the dashboard change** · Tested guest onboarding, creating a set from individual words, paging, grading, a second review and retained progress after reinstalling a build over the QA app. Repeated the answer test with meaning and pinyin on the front and the character on the back. The new card never displayed 八 in the captured sequence. Checked native Google cancellation, Apple sign-in without an Apple account, and the advertising privacy error.
- **35 unit tests** · Includes all 127 nonempty level combinations, 3,978 grading transitions spanning every initial three-card status combination, filter, page, card position and pair of grades, and 7,200 deterministic mixed actions. Also covers overlapping writes, corrupt imports, duplicate IDs, long names, deletion and conflicting edits.
- **Browser interactions** · All 62 production-build tests passed, 31 in each of WebKit and Chromium. Scenarios include dashboard ordering, same-name sets, deletion across reloads, fast flips and frame sampling, grading in every filter, skipping through the last day, undo, filters and search, selection across levels, drag reordering, recovery after a failed write, settings, tutorials, support, compact phone, landscape and tablet layouts.
- **Local Auth and Firestore emulators** · 20 scenarios per browser, plus a parent test in each run. The suite exercises the signed-in dashboard and set deletion, study controls through a failed sync and undo, account isolation, reload, simultaneous changes from independent snapshots, offline edits, all 10,057 references in one set, password reset, import recovery and account deletion. Apple and Google success callbacks, Apple revocation and ad outcomes use simulated native responses. The isolated test server permits only local connections.
- **Sign-in** · WebKit verified email/password login, dashboard load, reload and logout. Account creation, deletion and password resets were tested using the emulators.

The finite interaction matrix covers the listed combinations. It cannot cover arbitrary-length input sequences or every iOS version. An abrupt termination before a local transaction commits can still lose the last action. Offline edits and relaunch were tested after local persistence.

## Before distribution

1. Review the Apple Developer account, app metadata and applicable storefront requirements.
2. Check the iOS app in AdMob Privacy & messaging. Verify the consent flow and banner on a test device. The app suppresses the banner when consent cannot be established.
3. Install a TestFlight update over a known 1.0.1 guest set. Confirm words, settings and the saved day survive. Check successful native Apple and Google sign-in using controlled test accounts.
4. Confirm signing and build processing in App Store Connect. App Review and public rollout are separate steps after beta testing.

## Reproduce locally

Use an nvm-managed Node runtime and the npm lockfile. The verification machine used Node 24, Xcode 26.6, Java 21 and Firebase CLI. From the repository root, set up the web client in `frontend/.env.local` using `frontend/.env.example`. Keep that file, the Google plist and the generated xcconfig out of Git.

```sh
source "$HOME/.nvm/nvm.sh"
nvm use default
command -v node
command -v npm
cd frontend
npm ci
npx playwright install webkit chromium
npm test
npm run e2e
```

Run the emulators from the repository root with Java 21 on PATH. The test runner verifies the demo project ID and both local endpoints.

```sh
for engine in webkit chromium
do
  TEST_BROWSER="$engine" firebase emulators:exec --config firebase.test.json \
    --only auth,firestore --project demo-hsk \
    'cd frontend && npx --no-install tsx --test tests/emulator/flows.test.ts' || exit 1
done
```

For simulator testing, run the following from `frontend` with the authenticated Firebase CLI on PATH. The setup script reads the existing iOS registration and creates local client configuration. Test and release modes use separate ad unit IDs.

```sh
./ios/configure-firebase.sh
VITE_ADS_MODE=test npm run build
npx cap sync ios
open ios/App/App.xcodeproj
```

For a local release archive, run from `frontend` after the iOS setup. Use a fresh output path per archive. Never point a release build at the emulator.

```sh
export VITE_ADS_MODE=live
npm run release:check
npm run build
TEST_BUILD=1 npm run e2e
npx cap sync ios
archive="$PWD/../.qa/HSK Learner 1.0.2 (11).xcarchive"
mkdir -p "$PWD/../.qa"
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$archive" archive
app="$archive/Products/Applications/App.app"
codesign --verify --deep --strict "$app"
npm run release:check -- "$app"
```

Build 9 was the earlier TestFlight build. Build 10 added the consolidated dashboard. Build 11 also removes the native banner on screens up to 500 CSS pixels tall, including phones in landscape. The release check compares the compiled web resources with the archive, validates both Firebase clients, Apple bundle metadata, Google callback scheme, ad mode, plugin list, local fonts, vocabulary files and the absence of emulator markers. It performs no upload.
