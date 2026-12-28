import {
  collection,
  doc,
  getDocs,
  getDoc,
  getDocsFromCache,
  getDocFromCache,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  runTransaction,
  serverTimestamp,
  type DocumentSnapshot,
} from "firebase/firestore";
import { discardProgress, withPendingProgress } from "./studyProgress";
import { db } from "../firebase/firebaseConfig";
import type { VocabItem, VocabSetDoc } from "../types";
import { GUEST_UID, guestStore, importGuestData } from "./guestStore";
import { cachedRead, cleanPatch, dateMillis, setName, uniqueItems } from "./setData";

export type SetWithId = VocabSetDoc & { id: string };
export type ListedSet = SetWithId & { readError?: string };

const setsRef = (uid: string) => collection(db, "users", uid, "sets");
const setRef = (uid: string, setId: string) => doc(setsRef(uid), setId);

function readSet(set: SetWithId) {
  return { ...set, name: setName(set.name, "read"), items: uniqueItems(set.items) };
}

// An invalid document must not block access to every other set. We never save
// this display-only placeholder, and opening the set still requires validation.
function listed(set: SetWithId): ListedSet {
  try {
    return readSet(set);
  } catch (error) {
    return {
      ...set,
      name: typeof set.name === "string" ? set.name : "Unreadable set",
      items: [],
      readError: (error as Error).message,
    };
  }
}

function fromSnapshot(snap: DocumentSnapshot) {
  return { ...snap.data({ serverTimestamps: "estimate" }), id: snap.id } as SetWithId;
}

export async function createSet(uid: string, name: string, items: VocabItem[]) {
  const value = {
    name: setName(name),
    items: uniqueItems(items),
    shuffled: false,
    subsetSize: null,
    lastAccessedAt: null,
    lastDeckPage: null,
  };
  if (!value.items.length) throw new Error("Choose at least one word.");
  if (uid === GUEST_UID) {
    const id = "guest-" + Array.from(crypto.getRandomValues(new Uint8Array(16)),
      (v) => v.toString(16).padStart(2, "0")).join("");
    const now = new Date().toISOString();
    await guestStore.create({ ...value, id, createdAt: now, updatedAt: now });
    return id;
  }
  const ref = await addDoc(setsRef(uid), {
    ...value,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

export async function getUserSets(uid: string, onCached?: (sets: ListedSet[]) => void) {
  if (uid === GUEST_UID)
    return (await guestStore.sets()).map(listed)
      .sort((a, b) => dateMillis(b.createdAt) - dateMillis(a.createdAt));
  const q = query(setsRef(uid), orderBy("createdAt", "desc"));
  const decode = (snap: DocumentSnapshot) => listed(fromSnapshot(snap));
  return cachedRead(
    async () => {
      const snap = await getDocsFromCache(q);
      return snap.empty ? undefined : withPendingProgress(uid, snap.docs.map(decode));
    },
    async () => withPendingProgress(uid, (await getDocs(q)).docs.map(decode)),
    onCached
  );
}

export async function getSet(uid: string, setId: string, onCached?: (set: SetWithId) => void) {
  if (uid === GUEST_UID) {
    const set = await guestStore.get(setId);
    if (!set) throw new Error("Set not found");
    return readSet(set);
  }
  const ref = setRef(uid, setId);
  const visible = async (snap: DocumentSnapshot) =>
    (await withPendingProgress(uid, [readSet(fromSnapshot(snap))]))[0];
  return cachedRead(
    async () => {
      const snap = await getDocFromCache(ref);
      return snap.exists() ? visible(snap) : undefined;
    },
    async () => {
      const snap = await getDoc(ref);
      if (!snap.exists()) throw new Error("Set not found");
      return visible(snap);
    },
    onCached
  );
}

export async function updateSet(uid: string, setId: string, data: Partial<VocabSetDoc>) {
  const patch = cleanPatch(data);
  if (uid === GUEST_UID) return guestStore.patch(setId, patch);
  await updateDoc(setRef(uid, setId), { ...patch, updatedAt: serverTimestamp() });
}

export async function deleteSet(uid: string, setId: string) {
  if (uid === GUEST_UID) return guestStore.remove(setId);
  await deleteDoc(setRef(uid, setId));
  await discardProgress(uid, setId);
}

export async function touchSet(uid: string, setId: string) {
  if (uid === GUEST_UID) return guestStore.patch(setId, { lastAccessedAt: new Date().toISOString() });
  await updateDoc(setRef(uid, setId), { lastAccessedAt: serverTimestamp() });
}

export async function saveLastPage(uid: string, setId: string, lastDeckPage: number) {
  const patch = cleanPatch({ lastDeckPage });
  if (uid === GUEST_UID) return guestStore.patch(setId, patch);
  await updateDoc(setRef(uid, setId), patch);
}

export async function importGuestSets(uid: string) {
  await importGuestData(uid, async ({ id, ...data }) => {
    const ref = setRef(uid, id);
    const createdAt = new Date(dateMillis(data.createdAt));
    await runTransaction(db, async (tx) => {
      const current = await tx.get(ref);
      if (current.exists()) {
        // Retry after a committed upload with an interrupted local cleanup.
        if (dateMillis(fromSnapshot(current).createdAt) !== createdAt.getTime())
          throw new Error("A different set already uses this ID. Your local copy is safe.");
        return;
      }
      tx.set(ref, {
        ...data,
        createdAt,
        updatedAt: serverTimestamp(),
        lastAccessedAt: data.lastAccessedAt ? new Date(dateMillis(data.lastAccessedAt)) : null,
      });
    });
  });
}
