import { openDB, type DBSchema } from "idb";
import type { UserPreferences, VocabSetDoc } from "../types";
import { cleanPatch, dateMillis, prepareGuestImport } from "./setData";

export const GUEST_UID = "guest";
export type GuestSet = VocabSetDoc & { id: string };

interface OfflineDB extends DBSchema {
  sets: { key: string; value: GuestSet };
  meta: { key: string; value: string | boolean | UserPreferences };
}

// A hard reload can abort an IndexedDB transaction between reading the
// import lock and writing the set. Only serialize edits still in flight at
// pagehide, in this tab, and only until a successful recovery or sign-out.
interface PendingEdit {
  id: string;
  fields: Partial<VocabSetDoc>;
  updatedAt: string;
}
const pending = new Set<PendingEdit>();
const recoveryKey = "hsk-guest-pending-v1";
function forgetPending() {
  try { sessionStorage.removeItem(recoveryKey); } catch { /* Storage disabled */ }
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    if (!pending.size) return;
    try {
      sessionStorage.setItem(recoveryKey, JSON.stringify([...pending]));
    } catch { /* IndexedDB remains the primary store if storage is full. */ }
  });
}

// Preserve the installed app's origin, database version, store names and keys.
async function openOfflineDB() {
  const db = await openDB<OfflineDB>("hsk-offline-v1", 1, {
    upgrade(db) {
      db.createObjectStore("sets", { keyPath: "id" });
      db.createObjectStore("meta");
    },
  });
  let edits: PendingEdit[];
  try {
    const raw = sessionStorage.getItem(recoveryKey);
    if (!raw) return db;
    edits = JSON.parse(raw);
    if (!Array.isArray(edits)) throw new Error("Invalid recovery data");
  } catch {
    forgetPending();
    return db;
  }
  const tx = db.transaction(["sets", "meta"], "readwrite");
  const meta = tx.objectStore("meta");
  const sets = tx.objectStore("sets");
  if ((await meta.get("guestSession")) === true && !(await meta.get("importOwner"))) {
    for (const edit of edits) {
      if (!edit || typeof edit.id !== "string" || !Date.parse(edit.updatedAt)) continue;
      const current = await sets.get(edit.id);
      if (!current || dateMillis(current.updatedAt) > Date.parse(edit.updatedAt)) continue;
      let fields: Partial<VocabSetDoc>;
      try {
        fields = cleanPatch(edit.fields);
      } catch {
        // A damaged recovery entry must not prevent access to the original.
        continue;
      }
      await sets.put({
        ...current, ...fields,
        id: current.id, createdAt: current.createdAt, updatedAt: edit.updatedAt,
      });
    }
  }
  await tx.done;
  forgetPending();
  return db;
}

let connection: ReturnType<typeof openOfflineDB> | undefined;
function database() {
  return (connection ??= openOfflineDB().catch((error) => {
    connection = undefined;
    throw error;
  }));
}

// Check the account lock in the same transaction as each edit. A slow page
// bookmark and a study edit must merge, even when dispatched in the same tick.
async function writable(owner?: string) {
  const tx = (await database()).transaction(["sets", "meta"], "readwrite");
  const lock = await tx.objectStore("meta").get("importOwner");
  if (lock !== owner) {
    await tx.done;
    throw new Error("Guest import in progress. Sign in again to finish syncing.");
  }
  return tx;
}

export const guestStore = {
  async sets() {
    return (await database()).getAll("sets");
  },
  async get(id: string) {
    return (await database()).get("sets", id);
  },
  async create(value: GuestSet) {
    const tx = await writable();
    await Promise.all([tx.objectStore("sets").add(value), tx.done]);
  },
  async patch(id: string, fields: Partial<VocabSetDoc>) {
    const edit = { id, fields, updatedAt: new Date().toISOString() };
    pending.add(edit);
    try {
      const tx = await writable();
      const sets = tx.objectStore("sets");
      const existing = await sets.get(id);
      if (!existing) {
        await tx.done;
        throw new Error("Set not found");
      }
      await Promise.all([
        sets.put({ ...existing, ...fields, id, updatedAt: edit.updatedAt }),
        tx.done,
      ]);
    } finally {
      pending.delete(edit);
    }
  },
  async remove(id: string, owner?: string) {
    const tx = await writable(owner);
    await Promise.all([tx.objectStore("sets").delete(id), tx.done]);
  },
  async prefs() {
    return (await database()).get("meta", "preferences") as Promise<UserPreferences | undefined>;
  },
  // Initialize only once. A second tab may already have completed onboarding.
  async savePrefs(value: UserPreferences) {
    const tx = await writable();
    const meta = tx.objectStore("meta");
    const current = await meta.get("preferences");
    if (!current) await meta.put(value, "preferences");
    await tx.done;
    return current && typeof current === "object" ? current : value;
  },
  async patchPrefs(fields: Partial<UserPreferences>) {
    const tx = await writable();
    const meta = tx.objectStore("meta");
    const current = await meta.get("preferences");
    if (!current || typeof current !== "object") {
      await tx.done;
      throw new Error("Guest session has ended. Open guest study again.");
    }
    await Promise.all([
      meta.put({ ...current, ...fields, updatedAt: new Date().toISOString() }, "preferences"),
      tx.done,
    ]);
  },
  async session() {
    return (await (await database()).get("meta", "guestSession")) === true;
  },
  async setSession(active: boolean) {
    const db = await database();
    if (!active) {
      forgetPending();
      await db.put("meta", false, "guestSession");
      return;
    }
    const tx = await writable();
    await Promise.all([tx.objectStore("meta").put(true, "guestSession"), tx.done]);
  },
  async importOwner() {
    return (await database()).get("meta", "importOwner") as Promise<string | undefined>;
  },
};

/** Validate and claim in one transaction. Remove a copy only after cloud commit.
 * A retry, including after restart, belongs to the same account and uses the
 * original set ID. Never delete a different account's pending import.
 */
export async function importGuestData(
  uid: string,
  commit: (set: GuestSet) => Promise<void>
) {
  if (!uid || uid === GUEST_UID) throw new Error("Sign in to import your sets.");
  const claim = (await database()).transaction(["sets", "meta"], "readwrite");
  const meta = claim.objectStore("meta");
  const owner = await meta.get("importOwner");
  if (owner && owner !== uid) {
    await claim.done;
    throw new Error("Sign in to the account that started this import to finish syncing.");
  }
  const local = await claim.objectStore("sets").getAll();
  if (!owner && !local.length) {
    await claim.done;
    return;
  }
  // A malformed later set must not lock a first-time import, or let a
  // different account take over a retry of an already claimed import.
  const prepared = local.map(prepareGuestImport);
  await Promise.all([meta.put(uid, "importOwner"), claim.done]);
  forgetPending();
  for (const set of prepared) {
    await commit(set);
    await guestStore.remove(set.id, uid);
  }
  const finish = await writable(uid);
  const store = finish.objectStore("meta");
  await Promise.all([
    store.delete("importOwner"),
    store.delete("preferences"),
    store.put(false, "guestSession"),
    finish.done,
  ]);
}
