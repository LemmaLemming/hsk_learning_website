# HSK Learner

[iOS 1.0.2 release notes, verification and build instructions](docs/IOS_RELEASE.md)

HSK Learner is an iOS and web vocabulary app. Guests and signed-in learners
create custom vocabulary **sets** from the static HSK 1–7 word lists, adjust
display preferences (simplified/traditional, which fields to show), and study
sets with per-set controls (shuffle, divide into subsets, add/remove vocab).
Each word is tagged **unlearned / learnt / skipped**. Guest data is stored in
IndexedDB. Signing in from an active guest session imports sets into Cloud Firestore.

## Stack

- **Frontend:** React 19 + TypeScript + Vite
- **iOS** uses Capacitor 8 with Swift Package Manager.
- **Backend** uses Firebase Auth (email/password, Google and Apple) and Cloud Firestore.
- **Database:** Firestore `(default)` database, `asia-southeast1` (Singapore)

## Architecture: minimal backend work

- HSK vocab data (`hsk_vocab_list/*.min.json`) is copied into
  `frontend/public/data/` and served as **static assets** by Vite. It is never
  stored in Firestore.
- Firestore stores **only**:
  - `users/{uid}` — global display preferences
  - `users/{uid}/sets/{setId}` — set metadata + lightweight vocab references
    (`{ level, vocabId, status }`).
- All filtering, shuffling, subset division, and hydration (joining references
  with static JSON) happen **client-side**.
- Study edits are queued locally on change. Cloud writes are grouped over
  500 ms and merged with the current set in a Firestore transaction.

## Firestore data model

```
users/{uid}
  displayName: string
  characterType: "simplified" | "traditional"
  flashcardFrontFields / flashcardBackFields: string[]
  pageSize: 10 | 25 | 50 | 100
  onboardingComplete / hasSeenCreateSetTutorial: boolean
  occupation: string | null
  targetLevels: number[]
  visibleFields: string[]   // pinyin, toneNumber, wadeGiles, bopomofo,
                            // gwoyeu, meaning, partsOfSpeech, radical,
                            // frequency, classifiers
  createdAt / updatedAt: Timestamp

users/{uid}/sets/{setId}
  name: string
  shuffled: boolean
  subsetSize: number | null
  lastAccessedAt: Timestamp | null
  lastDeckPage: number | null
  createdAt / updatedAt: Timestamp
  items: [{ level: number, vocabId: number, status: "unlearned"|"learnt"|"skipped" }]
```

## Project layout

```
frontend/
  ios/App/                   # Capacitor Xcode project
  tests/                     # unit tests and Firebase emulator scenarios
  e2e/                       # WebKit and Chromium interaction tests
  src/
    main.tsx                 # entry; BrowserRouter + AuthProvider
    App.tsx                  # routes
    style.css                # retro theme, phone and tablet layouts
    contexts/AuthContext.tsx # onAuthStateChanged + useAuth()
    components/              # Login, ProtectedRoute, VocabCard, GlobalSettings,
                             # AddVocabModal
    pages/                   # SetList (dashboard), Onboarding, CreateSet, SetDetail
    services/                # guest storage, account sync, set edits and vocabulary
    hooks/                   # useVocabData, useAutosave
    utils/vocab.ts           # display helpers (character + field rendering)
    firebase/firebaseConfig.ts
firestore.rules              # Firestore security rules
firebase.test.json           # isolated local Auth and Firestore emulators
hsk_vocab_list/              # source HSK 1-7 JSON
```

## Setup

1. **Install dependencies**

   ```bash
   cd frontend
   npm ci
   ```

2. **Configure Firebase env vars**

   Copy `.env.example` to `.env.local` and fill in your Firebase web-app values.

   ```bash
   cp .env.example .env.local
   ```

   Required: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`,
   `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`,
   `VITE_FIREBASE_MESSAGING_SENDER_ID` and `VITE_FIREBASE_APP_ID`.

3. **Use the existing services**

   The existing Firebase project has Email/Password, Google and Apple enabled.
   Guest mode uses local storage. Use the isolated emulator configuration in
   the release notes for tests that change accounts or database records.

## Run locally

```bash
cd frontend
npm run dev        # http://localhost:5173
```

Production build:

```bash
npm run build      # tsc && vite build
npm run preview
```

## Security rules

`firestore.rules` is exercised by the local emulator tests.

- **No public/anonymous access.** Everything requires authentication.
- Users may only read/write their **own** `users/{uid}` doc and their own
  `users/{uid}/sets/{setId}` subcollection.
- **Strict schema** via `keys().hasOnly(...)` — no extra fields can be injected
  (which also blocks role/privilege escalation since no role fields exist).
- **Data validation:** string length caps, enum checks, list-size caps to
  prevent 1 MB+ resource-exhaustion writes.
- `createdAt` is **immutable** on update.

> ⚠️ These are **prototype** rules and should be reviewed before publishing to a
> broad audience. The rules language has no loops, so individual elements of the
> `items` array can't be schema-validated inside rules — only the list type and
> overall size cap are enforced there. Consider server-side validation if you
> need strict per-item enforcement.

## Testing / verification checklist

1. Sign in with Google → app creates `users/{uid}` with defaults.
2. Change display prefs (traditional + bopomofo) → doc updates.
3. Create a set from HSK 1 + HSK 2 (491 items) → appears in list.
4. Shuffle → order changes and persists.
5. Divide into subsets of 50 → 10 subsets (9×50 + 1×41).
6. Tag items learnt/skipped → filters work.
7. Close tab / reopen → state preserved (autosave flush).
8. Add vocab from HSK 3 to an existing set; remove vocab.
9. Delete a set.
10. Sign out → protected routes redirect to `/login`.
