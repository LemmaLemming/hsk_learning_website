import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { confirmPasswordReset } from "firebase/auth";
import {
  disableNetwork, doc, enableNetwork, getDocFromServer, getDocsFromServer,
  collection, onSnapshot, setDoc, updateDoc, Timestamp,
} from "firebase/firestore";
import {
  auth, db, registerWithEmail, resetPassword, signInWithEmail, signOutProviders,
} from "../../src/firebase/firebaseConfig";
import { AuthProvider, useAuth } from "../../src/contexts/AuthContext";
import App from "../../src/App";
import { AccountSettings } from "../../src/components/Information";
import GlobalSettings from "../../src/components/GlobalSettings";
import StudyAdFooter from "../../src/components/StudyAdFooter";
import Login from "../../src/components/Login";
import { GUEST_UID, guestStore } from "../../src/services/guestStore";
import {
  saveStudyProgress, syncStudyProgress, withPendingProgress, type Progress,
} from "../../src/services/studyProgress";
import {
  createSet, deleteSet, getSet, getUserSets, importGuestSets, saveLastPage, touchSet, updateSet,
} from "../../src/services/setService";
import { getOrCreateUserDoc, updateUserPreferences, userDocRef } from "../../src/services/userService";
import { ALL_VISIBLE_FIELDS, type FlashcardField, type VocabItem } from "../../src/types";

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

check(auth.app.options.projectId === "demo-hsk" && db.app.options.projectId === "demo-hsk"
  && auth.emulatorConfig?.host === "127.0.0.1" && auth.emulatorConfig.port === 9099,
  "Emulator-only tests must run against demo-hsk.");

const state = sessionStorage;
const email = (state.email ??= crypto.randomUUID() + "@example.test");
const password = (state.password ??= crypto.randomUUID());
const words: VocabItem[] = [
  { level: 1, vocabId: 1, status: "learnt" },
  { level: 2, vocabId: 295, status: "skipped" },
  { level: 3, vocabId: 492, status: "unlearned" },
];
const profile = () => userDocRef(state.owner);
const deck = () => doc(profile(), "sets", state.deck);
async function rejects(operation: Promise<unknown>, expected: RegExp) {
  try { await operation; } catch (e) {
    const error = e as {code?: string; message?: string};
    check(expected.test(error.code ?? error.message ?? ""), "Unexpected rejection: " + error.message);
    return;
  }
  throw new Error("Expected rejection " + expected);
}
const denied = (op: Promise<unknown>) => rejects(op, /^permission-denied$/);

export async function register() {
  await guestStore.setSession(true);
  state.deck = await createSet(GUEST_UID, "  Imported  ", words);
  await updateSet(GUEST_UID, state.deck, { subsetSize: 2, shuffled: true });
  await saveLastPage(GUEST_UID, state.deck, 1);
  await touchSet(GUEST_UID, state.deck);
  const before = await getSet(GUEST_UID, state.deck);
  const { user } = await registerWithEmail(" " + email + " ", password);
  state.owner = user.uid;
  await getOrCreateUserDoc(user);
  const fields: FlashcardField[] = ["character", ...ALL_VISIBLE_FIELDS];
  await updateUserPreferences(user.uid, {
    visibleFields: [...ALL_VISIBLE_FIELDS], flashcardFrontFields: fields, flashcardBackFields: fields,
    characterType: "traditional", occupation: "teacher", targetLevels: [1,2,3,4,5,6,7],
    onboardingComplete: true, hasSeenCreateSetTutorial: true, pageSize: 100,
  });
  await importGuestSets(user.uid);
  await importGuestSets(user.uid);
  const sets = await getUserSets(user.uid);
  check(sets.length === 1 && sets[0].id === state.deck, "Import lost or duplicated a set");
  const data = (await getDocFromServer(deck())).data()!;
  check(data.name === "Imported" && data.subsetSize === 2 && data.lastDeckPage === 1
    && data.shuffled && data.items.map((w: VocabItem) => w.status).join() === "learnt,skipped,unlearned",
    "Imported set changed");
  check(data.createdAt.toDate().toISOString() === before.createdAt
    && data.lastAccessedAt.toDate().toISOString() === before.lastAccessedAt, "Import lost timestamps");
  check(!(await guestStore.session()) && !(await guestStore.sets()).length, "Guest cleanup failed");
}

export async function persistence() {
  await auth.authStateReady();
  const user = auth.currentUser;
  check(user && user.uid === state.owner, "Login did not survive reload");
  const prefs = await getOrCreateUserDoc(user);
  check(prefs.characterType === "traditional" && prefs.flashcardFrontFields.length === 11
    && prefs.flashcardBackFields.length === 11 && prefs.visibleFields.length === 10
    && prefs.onboardingComplete && prefs.targetLevels.length === 7, "Profile changed after reload");
  check((await getSet(state.owner, state.deck)).items.length === 3, "Set missing after reload");
}

export async function study() {
  const uid = state.owner;
  const id = state.deck;
  const revised = [words[1], words[0], words[2], { ...words[0], status: "skipped" as const }];
  await Promise.all([
    updateSet(uid, id, { items: revised, shuffled: false }),
    saveLastPage(uid, id, 0), touchSet(uid, id),
    updateSet(uid, id, { items: revised }), saveLastPage(uid, id, 1),
  ]);
  const data = (await getDocFromServer(deck())).data()!;
  check(data.lastDeckPage === 1 && !data.shuffled && data.lastAccessedAt instanceof Timestamp,
    "A concurrent write overwrote an unrelated field");
  check(data.items.length === 3 && data.items[1].status === "learnt"
    && data.items[1].vocabId === 1, "Repeat grading changed status or order");

  await disableNetwork(db);
  let write;
  try {
    const local = new Promise<void>((resolve, reject) => {
      const stop = onSnapshot(deck(), snap => {
        if (snap.metadata.hasPendingWrites && snap.get("name") === "Edited offline") {
          stop();
          resolve();
        }
      }, reject);
    });
    write = updateSet(uid, id, { name: "Edited offline" });
    await local;
  } finally { await enableNetwork(db); }
  await write;
  check((await getDocFromServer(deck())).get("name") === "Edited offline", "Pending edit lost");
}

const progress = ({items, shuffled, subsetSize}: Progress): Progress => ({items, shuffled, subsetSize});
const mark = (value: Progress, index: number, status: VocabItem["status"]): Progress => ({
  ...value,
  items: value.items.map((item, i) => i === index ? {...item, status} : item),
});

export async function concurrent() {
  const uid = state.owner;
  const id = state.shared = await createSet(uid, "Shared", words.map(item => ({...item, status:"unlearned"})));
  const ref = doc(profile(), "sets", id);
  const first = progress(await getSet(uid, id));
  const second = progress(await getSet(uid, id));
  await saveStudyProgress(uid, id, first, {...mark(first, 0, "learnt"), subsetSize: 2});
  await updateSet(uid, id, { name: "Renamed" });
  await saveStudyProgress(uid, id, second, mark(second, 1, "learnt"));
  const remote = (await getDocFromServer(ref)).data()!;
  check(remote.items.map((i: VocabItem) => i.status).join() === "learnt,learnt,unlearned"
    && remote.name === "Renamed" && remote.subsetSize === 2, "Stale view replaced another device's edit");
  const before = progress(await getSet(uid, id));
  const after = mark(before, 2, "learnt");
  await Promise.all([saveStudyProgress(uid, id, before, after), saveStudyProgress(uid, id, after, before)]);
  check((await getDocFromServer(ref)).get("items")[2].status === "unlearned", "Quick undo lost");

  Object.defineProperty(navigator, "onLine", {value: false, configurable: true});
  try {
    await saveStudyProgress(uid, id, before, after);
    check((await getSet(uid, id)).items[2].status === "learnt"
      && (await getUserSets(uid)).find(set => set.id === id)?.items[2].status === "learnt",
      "An offline edit vanished from a local view");
    check((await withPendingProgress("someone-else", [{...before, id}]))[0].items[2].status === "unlearned",
      "An offline edit leaked between accounts");
    check((await getDocFromServer(ref)).get("items")[2].status === "unlearned", "Offline grade reached server");
  } finally { Reflect.deleteProperty(navigator, "onLine"); }
  const added: VocabItem = {level: 1, vocabId: 2, status: "unlearned"};
  await updateSet(uid, id, { items: [...mark(before, 0, "unlearned").items, added] });
}

export async function reconnect() {
  await auth.authStateReady();
  const uid = state.owner;
  const id = state.shared;
  const ref = doc(profile(), "sets", id);
  const reopened = progress(await getSet(uid, id));
  check(reopened.items[2].status === "learnt", "Queued grade missing after reload");
  Object.defineProperty(navigator, "onLine", {value: false, configurable: true});
  try {
    await saveStudyProgress(uid, id, reopened, mark(reopened, 3, "learnt"));
  } finally { Reflect.deleteProperty(navigator, "onLine"); }
  await syncStudyProgress(uid);
  const current = (await getDocFromServer(ref)).data()!;
  check(current.items.map((i: VocabItem) => i.status).join() === "unlearned,learnt,learnt,learnt",
    "Offline replay lost an edit");
  const before = progress(await getSet(uid, id));
  await deleteSet(uid, id);
  await rejects(saveStudyProgress(uid, id, before, mark(before, 0, "learnt")), /deleted/);
  await syncStudyProgress(uid);
  check(!(await getDocFromServer(ref)).exists(), "Late edit recreated a deleted set");
}

export async function mountStudy() {
  const uid = state.owner;
  const items: VocabItem[] = [1,2].map(vocabId => ({level: 1, vocabId, status: "unlearned"}));
  const id = state.ui = await createSet(uid, "Button test", items);
  await updateSet(uid, id, { subsetSize: 2 });
  const router = createElement(MemoryRouter, { initialEntries: ["/sets/" + id] }, createElement(App));
  createRoot(document.getElementById("app")!).render(createElement(AuthProvider, { children: router }));
}

export async function checkGrade() {
  const snapshot = await getDocFromServer(doc(profile(), "sets", state.ui));
  const items = snapshot.get("items");
  check(items[0].status === "learnt" && items[1].status === "unlearned", "Incorrect grade saved");
  if (state.checked) {
    check(snapshot.get("updatedAt").toMillis() === Number(state.checked), "Review rewrote progress");
  }
  state.checked = String(snapshot.get("updatedAt").toMillis());
}

export async function checkUndo() {
  const snapshot = await getDocFromServer(doc(profile(), "sets", state.ui));
  check(snapshot.get("items").every((item: VocabItem) => item.status === "unlearned"),
    "Undo after interrupted sync left a stale status");
}

export async function checkDashboardDeletion() {
  check(!(await getDocFromServer(doc(profile(), "sets", state.ui))).exists(), "Deleted set still on server");
  check((await getDocFromServer(deck())).exists(), "Dashboard deleted the wrong set");
}

export function interruptCommit() {
  Object.defineProperty(navigator, "locks", {
    value: { request: async () => { throw new Error("Simulated interruption"); } },
    configurable: true,
  });
}

export async function allLevels() {
  const items: VocabItem[] = [];
  for (let level = 1; level <= 7; level++) {
    const response = await fetch("/data/" + level + ".min.json");
    for (const row of await response.json())
      items.push({ level, vocabId: row.id, status: "unlearned" });
  }
  check(items.length === 10057, "Unexpected vocabulary size");
  const id = await createSet(state.owner, "Every word", items);
  items[items.length - 1].status = "learnt";
  await updateSet(state.owner, id, { items, subsetSize: 10000 });
  const saved = await getSet(state.owner, id);
  check(saved.items.length === items.length && saved.items.at(-1)?.status === "learnt",
    "Full deck truncated");
  await deleteSet(state.owner, id);
  await rejects(getSet(state.owner, id), /not found/);
}

export async function rules() {
  for (const fields of [
    { createdAt: new Date(0) }, { pageSize: 500 }, { flashcardBackFields: Array(12).fill("meaning") },
    { visibleFields: Array(11).fill("pinyin") }, { unexpected: true },
  ]) await denied(updateDoc(profile(), fields));
  for (const fields of [
    { createdAt: new Date(0) }, { lastDeckPage: -1 }, { name: "" }, { shuffled: null },
    { subsetSize: 10001 }, { items: "invalid" }, { items: Array(20001).fill(null) },
  ]) await denied(updateDoc(deck(), fields));
  check((await getDocFromServer(deck())).get("name") === "Edited offline", "Denied update persisted");
}

export async function identity() {
  // Simulate an ID collision first, then recovery under the original account.
  const id = await createSet(GUEST_UID, "Local", words);
  const local = (await guestStore.get(id))!;
  const conflict = doc(profile(), "sets", id);
  await setDoc(conflict, { ...(await getDocFromServer(deck())).data(), createdAt: new Date(0) });
  await rejects(importGuestSets(state.owner), /different set/);
  check((await guestStore.get(id))?.name === "Local", "Collision destroyed local data");
  await signOutProviders();
  await denied(getDocFromServer(profile()));
  await denied(getDocFromServer(deck()));
  const other = await registerWithEmail(crypto.randomUUID() + "@example.test", password);
  await getOrCreateUserDoc(other.user);
  check((await getUserSets(other.user.uid)).length === 0, "Another user's set leaked");
  await denied(getDocFromServer(profile()));
  await denied(getDocsFromServer(collection(profile(), "sets")));
  await denied(updateSet(state.owner, state.deck, { name: "invalid" }));
  await denied(deleteSet(state.owner, state.deck));
  await rejects(importGuestSets(other.user.uid), /account/);
  await signOutProviders();
  await signInWithEmail(email, password);
  await deleteSet(state.owner, id);
  await importGuestSets(state.owner);
  check((await getSet(state.owner, id)).name === "Local", "Retry lost data");
  // A crash after the remote commit could leave the old local record behind.
  await updateSet(state.owner, id, { name: "New cloud name" });
  await guestStore.create(local);
  await importGuestSets(state.owner);
  check((await getSet(state.owner, id)).name === "New cloud name", "Retry overwrote newer progress");
  check((await getUserSets(state.owner)).length === 2 && !await guestStore.importOwner(),
    "Recovery left a duplicate or lock");
}

export async function reset() {
  await signOutProviders();
  await rejects(signInWithEmail(email, "incorrect"), /^auth\/(invalid-credential|wrong-password)$/);
  await resetPassword(email);
  const endpoint = "http://127.0.0.1:9099/emulator/v1/projects/demo-hsk/oobCodes";
  const response = await fetch(endpoint);
  const record = (await response.json()).oobCodes.find((entry: { email: string }) => entry.email === email);
  check(record?.oobCode, "Missing local password reset code");
  state.changed = crypto.randomUUID();
  await confirmPasswordReset(auth, record.oobCode, state.changed);
  await rejects(signInWithEmail(email, password), /^auth\/(invalid-credential|wrong-password)$/);
  const user = (await signInWithEmail(" " + email + " ", state.changed)).user;
  check(user.uid === state.owner, "Reset changed the account");
}

export function mountSettings() {
  function Panel() {
    const { loading, user } = useAuth();
    if (loading) return null;
    return user ? createElement(AccountSettings) : createElement("p", null, "Signed out");
  }
  createRoot(document.getElementById("app")!).render(
    createElement(AuthProvider, { children: createElement(Panel) })
  );
}
export async function profileExists() {
  check((await getDocFromServer(profile())).exists(), "Cancel deleted the profile");
  check((await getUserSets(state.owner)).length === 2, "Cancel deleted the study sets");
}
export async function deletionComplete() {
  await rejects(signInWithEmail(email, state.changed), /^auth\/(invalid-credential|user-not-found)$/);
  await noCloudData();
}
export async function noCloudData() {
  check(!auth.currentUser, "Local account remained signed in after deletion");
  // This owner-only endpoint is on the local emulator and inspects only this synthetic account.
  const endpoint = "http://127.0.0.1:8080/v1/projects/demo-hsk/databases/(default)/documents/users/" + state.owner;
  const headers = { Authorization: "Bearer owner" };
  check((await fetch(endpoint, { headers })).status === 404, "Profile was not deleted");
  const response = await fetch(endpoint + "/sets", { headers });
  check(response.ok && !(await response.json()).documents?.length, "Orphaned sets left after deletion");
}

export async function mountLogin() {
  await auth.authStateReady();
  await signOutProviders();
  state.removeItem("retry");
  await guestStore.setSession(true);
  state.expectedSet = await createSet(GUEST_UID, "Before sign-in", words);
  function Panel() {
    const { user, isGuest, loading } = useAuth();
    if (loading) return null;
    if (!user || isGuest) return createElement(Login);
    return createElement("p", null, auth.currentUser!.providerData[0].providerId);
  }
  const login = createElement(MemoryRouter, { initialEntries: ["/login?link=1"] }, createElement(Panel));
  createRoot(document.getElementById("app")!).render(createElement(AuthProvider, { children: login }));
}

export async function mountAdSettings() {
  const prefs = await getOrCreateUserDoc({uid: GUEST_UID, email: null, displayName: "Guest"});
  const root = createRoot(document.getElementById("app")!);
  function show(paused: boolean) {
    const panel = createElement("section", null,
      createElement(GlobalSettings, {prefs, onSave() {}}),
      createElement(StudyAdFooter, {paused}),
      createElement("button", {onClick: () => show(!paused)}, paused ? "Study" : "Pause")
    );
    root.render(createElement(AuthProvider, {children: panel}));
  }
  show(false);
}

export async function checkLoginImport() {
  const user = auth.currentUser!;
  const sets = await getUserSets(user.uid);
  check(sets.length === 1 && sets[0].id === state.expectedSet && sets[0].items[0].status === "learnt",
    "The auth state change did not preserve guest progress");
  check(!await guestStore.session() && !await guestStore.importOwner(), "Guest session is still active");
  if (user.providerData[0].providerId === "apple.com") {
    await getOrCreateUserDoc(user);
    state.owner = user.uid;
  } else {
    await signOutProviders();
  }
}

export async function appleProfileIntact() {
  check(auth.currentUser && auth.currentUser.uid === state.owner, "Original session was lost");
  check((await getDocFromServer(profile())).exists(), "A failed revocation deleted the profile");
  const original = await getSet(state.owner, state.expectedSet);
  check(original.items[0].status === "learnt", "A failed revocation damaged study progress");
}
