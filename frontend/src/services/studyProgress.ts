import { openDB, type DBSchema } from "idb";
import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../firebase/firebaseConfig";
import type { VocabSetDoc } from "../types";
import { mergeStudy } from "../utils/mergeStudy";
import { uniqueItems } from "./setData";

export type Progress = Pick<VocabSetDoc, "items" | "shuffled" | "subsetSize">;
interface Edit {
  before: Progress;
  after: Progress;
  id: string;
  sealed?: boolean;
}
interface Pending {
  uid: string;
  setId: string;
  edits: Edit[];
}
interface PendingDB extends DBSchema {
  edits: { key: [string, string]; value: Pending; indexes: { byUser: string } };
}

// Firestore transactions require a network connection. Save to IndexedDB
// first so a network failure or a relaunch never discards a queued grade.
function openJournal() {
  return openDB<PendingDB>("hsk-study-edits-v1", 1, {
    upgrade(database) {
      database.createObjectStore("edits", { keyPath: ["uid", "setId"] })
        .createIndex("byUser", "uid");
    },
  });
}
let connection: ReturnType<typeof openJournal> | undefined;
function journal() {
  return connection ??= openJournal().catch(e => { connection = undefined; throw e; });
}

function replay(remote: Progress, edits: Edit[]): Progress {
  let result: Progress = {
    items: uniqueItems(remote.items),
    shuffled: remote.shuffled ?? false,
    subsetSize: remote.subsetSize ?? null,
  };
  for (const { before, after } of edits) {
    result = {
      items: mergeStudy(before.items, after.items, result.items),
      shuffled: before.shuffled !== after.shuffled ? after.shuffled : result.shuffled,
      subsetSize: before.subsetSize !== after.subsetSize ? after.subsetSize : result.subsetSize,
    };
  }
  return result;
}

function same(a: Progress, b: Progress) {
  return a.shuffled === b.shuffled && a.subsetSize === b.subsetSize &&
    a.items.length === b.items.length && a.items.every((item, i) =>
      item.level === b.items[i].level && item.vocabId === b.items[i].vocabId &&
      item.status === b.items[i].status);
}

export async function withPendingProgress<T extends Progress & {id: string}>(uid: string, sets: T[]) {
  const pending = await (await journal()).getAllFromIndex("edits", "byUser", uid);
  if (!pending.length) return sets;
  const byId = new Map(pending.map(item => [item.setId, item]));
  return sets.map(set => {
    const change = byId.get(set.id);
    return change && !("readError" in set) ? { ...set, ...replay(set, change.edits) } : set;
  });
}

export async function discardProgress(uid: string, setId?: string) {
  const tx = (await journal()).transaction("edits", "readwrite");
  const keys = setId ? [[uid, setId] as [string, string]] : await tx.store.index("byUser").getAllKeys(uid);
  for (const key of keys) await tx.store.delete(key);
  await tx.done;
}

async function commit(uid: string, setId: string) {
  if (!navigator.onLine || auth.currentUser?.uid !== uid) return;
  const local = await journal();
  const read = local.transaction("edits", "readwrite");
  const pending = await read.store.get([uid, setId]);
  if (!pending) return;
  // Freeze the submitted edits. An undo during a write must be a new edit.
  for (const edit of pending.edits) edit.sealed = true;
  await read.store.put(pending);
  await read.done;
  const ref = doc(db, "users", uid, "sets", setId);
  const exists = await runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return false;
    const data = replay(snap.data() as Progress, pending.edits);
    tx.update(ref, {
      ...data,
      ...(data.subsetSize === null ? {lastDeckPage: null} : {}),
      updatedAt: serverTimestamp(),
    });
    return true;
  });
  const tx = local.transaction("edits", "readwrite");
  const latest = await tx.store.get([uid, setId]);
  if (latest) {
    const submitted = new Set(pending.edits.map(edit => edit.id));
    latest.edits = latest.edits.filter(edit => !submitted.has(edit.id));
    if (!latest.edits.length) await tx.store.delete([uid, setId]);
    else await tx.store.put(latest);
  }
  await tx.done;
  if (!exists) throw new Error("This set was deleted on another device.");
}

const syncing = new Map<string, Promise<void>>();
function syncSet(uid: string, setId: string) {
  const key = JSON.stringify([uid, setId]);
  const run = () => commit(uid, setId);
  const previous = syncing.get(key) ?? Promise.resolve();
  const task = previous.catch(() => {}).then(() =>
    navigator.locks ? navigator.locks.request("study:" + key, run) : run()
  ).finally(() => { if (syncing.get(key) === task) syncing.delete(key); });
  syncing.set(key, task);
  return task;
}

export async function syncStudyProgress(uid: string) {
  const keys = await (await journal()).getAllKeysFromIndex("edits", "byUser", uid);
  let failure: unknown;
  for (const [, id] of keys) {
    try { await syncSet(uid, id); } catch (error) { failure ??= error; }
  }
  if (failure) throw failure;
}

const scheduled = new Map<string, symbol>();
export async function saveStudyProgress(
  uid: string, setId: string, before: Progress, after: Progress,
  onStored?: () => void, delay = 0,
) {
  const tx = (await journal()).transaction("edits", "readwrite");
  const pending: Pending = await tx.store.get([uid, setId]) ?? {uid, setId, edits: []};
  const last = pending.edits[pending.edits.length - 1];
  // Collapse consecutive local changes only while they have the same basis.
  // A reopened set can include new words from another device.
  if (last && !last.sealed && same(last.after, before)) last.after = after;
  else pending.edits.push({before, after, id: crypto.getRandomValues(new Uint32Array(4)).join("-")});
  await tx.store.put(pending);
  await tx.done;
  onStored?.();
  if (!navigator.onLine) return;
  if (delay) {
    const key = JSON.stringify([uid, setId]);
    const ticket = Symbol();
    scheduled.set(key, ticket);
    await new Promise(resolve => setTimeout(resolve, delay));
    if (scheduled.get(key) !== ticket) return;
    scheduled.delete(key);
  }
  await syncSet(uid, setId);
}
