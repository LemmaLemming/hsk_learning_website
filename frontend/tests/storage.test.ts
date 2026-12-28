import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDB } from "idb";
import { createAutosave } from "../src/hooks/useAutosave";
import { cachedRead, cleanPatch, dateMillis, prepareGuestImport, setName, uniqueItems } from "../src/services/setData";
import { importGuestData, guestStore, type GuestSet } from "../src/services/guestStore";
import type { UserPreferences, VocabItem } from "../src/types";

function fixture(id: string): GuestSet {
  return {
    id, name: "HSK 1", shuffled: false, subsetSize: 2,
    items: [
      { level: 1, vocabId: 1, status: "learnt" },
      { level: 1, vocabId: 2, status: "unlearned" },
      { level: 1, vocabId: 3, status: "skipped" },
    ],
    lastAccessedAt: null, lastDeckPage: null,
    createdAt: "2026-10-01T01:00:00.000Z", updatedAt: "2026-10-02T01:00:00.000Z",
  };
}

test("migrating from 1.0.1 preserves guest session, display settings, set IDs and progress", async () => {
  const legacy = await openDB("hsk-offline-v1", 1, {
    upgrade(db) {
      db.createObjectStore("sets", { keyPath: "id" });
      db.createObjectStore("meta");
    },
  });
  const original = fixture("guest-a");
  const prefs = { characterType: "traditional", hasSeenCreateSetTutorial: true } as UserPreferences;
  await legacy.put("sets", original);
  await legacy.put("meta", prefs, "preferences");
  await legacy.put("meta", true, "guestSession");
  legacy.close();
  assert.equal(await guestStore.session(), true);
  assert.deepEqual(await guestStore.prefs(), prefs);
  assert.deepEqual(await guestStore.get(original.id), original);
  await Promise.all([
    guestStore.patchPrefs({ pageSize: 25 }),
    guestStore.patchPrefs({ hasSeenCreateSetTutorial: false }),
  ]);
  const updated = await guestStore.prefs();
  assert.equal(updated?.characterType, "traditional");
  assert.equal(updated?.pageSize, 25);
  assert.equal(updated?.hasSeenCreateSetTutorial, false);
  await guestStore.setSession(false);
  assert.equal(await guestStore.session(), false);
  assert.deepEqual(await guestStore.sets(), [original]);
  await guestStore.remove(original.id);
});

test("overlapping page, touch, status and order writes merge without reinstating deleted sets", async () => {
  const original = fixture("guest-concurrent");
  await guestStore.create(original);
  await assert.rejects(guestStore.create(original));
  const items = original.items.slice().reverse();
  items[1] = { ...items[1], status: "learnt" };
  const lastAccessedAt = "2026-10-03T11:45:00.000Z";
  await Promise.all([
    guestStore.patch(original.id, { lastDeckPage: 3 }),
    guestStore.patch(original.id, { items, shuffled: true }),
    guestStore.patch(original.id, { lastAccessedAt }),
    guestStore.patch(original.id, { lastDeckPage: 4 }),
  ]);
  const saved = await guestStore.get(original.id);
  assert.deepEqual(saved?.items, items);
  assert.equal(saved?.createdAt, original.createdAt);
  assert.equal(saved?.shuffled, true);
  assert.equal(saved?.lastDeckPage, 4);
  assert.equal(saved?.lastAccessedAt, lastAccessedAt);
  await guestStore.remove(original.id);
  await assert.rejects(guestStore.patch(original.id, { items }), /not found/);
  assert.equal(await guestStore.get(original.id), undefined);
});

test("partial import is resumable only by its owner, retaining every unsynced local set", async () => {
  const a = fixture("guest-retry-a"), b = fixture("guest-retry-b");
  await guestStore.create(a);
  await guestStore.create(b);
  await guestStore.setSession(true);
  const commits: string[] = [];
  await assert.rejects(importGuestData("uid1", async (set) => {
    assert.deepEqual(await guestStore.get(set.id), set);
    if (set.id === b.id) throw new Error("disconnect");
    commits.push(set.id);
  }), /disconnect/);
  assert.deepEqual(await guestStore.sets(), [b]);
  assert.equal(await guestStore.importOwner(), "uid1");
  await assert.rejects(guestStore.setSession(true));
  await assert.rejects(guestStore.patch(b.id, { name: "changed" }));
  await assert.rejects(guestStore.create(a));
  await assert.rejects(guestStore.remove(b.id));
  await assert.rejects(importGuestData("uid2", async () => {}), /account/);
  assert.deepEqual(await guestStore.get(b.id), b);
  await importGuestData("uid1", async (set) => { commits.push(set.id); });
  await importGuestData("uid1", async (set) => { commits.push(set.id); });
  assert.deepEqual(commits, [a.id, b.id]);
  assert.equal(await guestStore.importOwner(), undefined);
  assert.equal(await guestStore.prefs(), undefined);
  assert.equal(await guestStore.session(), false);
  assert.deepEqual(await guestStore.sets(), []);
  await assert.rejects(guestStore.patchPrefs({ pageSize: 10 }), /session has ended/);
});

test("legacy guest name remains intact until cloud import, including after interruption", async () => {
  const start = "中".repeat(98) + "𠮷";
  const original = { ...fixture("guest-long"), name: start + "文词" };
  assert.equal(setName(original.name, "read"), original.name);
  assert.throws(() => setName(original.name), /100/);
  assert.equal(prepareGuestImport({ ...original, name: start + "文" }).name, start + "文");
  await guestStore.create(original);
  await guestStore.patch(original.id, { lastDeckPage: 1 });
  await assert.rejects(importGuestData("owner", async (upload) => {
    assert.equal(upload.name, start + "…");
    assert.equal([...upload.name].length, 100);
    throw new Error("disconnect");
  }), /disconnect/);
  assert.equal((await guestStore.get(original.id))?.name, original.name);
  await importGuestData("owner", async (upload) => {
    assert.equal(upload.name, start + "…");
    assert.deepEqual(upload.items, original.items);
    assert.equal(upload.lastDeckPage, 1);
  });
  assert.equal(await guestStore.get(original.id), undefined);
});

test("malformed local data cannot begin a partial transfer or release an existing claim", async () => {
  const a = fixture("guest-valid-a");
  const b = { ...fixture("guest-valid-b"), subsetSize: -1 };
  await guestStore.create(a);
  await guestStore.create(b);
  const commit = async () => { assert.fail("Unexpected upload before validation"); };
  await assert.rejects(importGuestData("owner", commit), /deck size/);
  assert.equal(await guestStore.importOwner(), undefined);
  assert.deepEqual(await guestStore.sets(), [a, b]);
  const legacy = await openDB("hsk-offline-v1", 1);
  await legacy.put("meta", "owner", "importOwner");
  await assert.rejects(importGuestData("owner", commit), /deck size/);
  assert.equal(await guestStore.importOwner(), "owner");
  await assert.rejects(importGuestData("different", commit), /account/);
  assert.deepEqual(await guestStore.sets(), [a, b]);
  await legacy.put("sets", { ...b, subsetSize: 1 });
  legacy.close();
  await importGuestData("owner", async () => {});
  assert.equal(await guestStore.importOwner(), undefined);
  for (const bad of [
    { name: "  " }, { shuffled: null }, { lastDeckPage: -1 }, { items: null },
    { id: "sets/subpath" }, { createdAt: "invalid" }, { lastAccessedAt: "invalid" },
  ]) assert.throws(() => prepareGuestImport({ ...a, ...bad } as GuestSet));
});

test("duplicate progress keeps learnt ahead of skipped and maintains first occurrence order", () => {
  const statuses = ["unlearned", "skipped", "learnt"] as const;
  const [word, next] = fixture("set").items;
  for (const status of statuses) for (const other of statuses) {
    const items = [{ ...word, status }, next, { ...word, status: other }];
    const expected = statuses[Math.max(statuses.indexOf(status), statuses.indexOf(other))];
    const result = uniqueItems(items);
    assert.deepEqual(result, [{ ...word, status: expected }, next]);
    assert.equal(items[0].status, status);
    assert.deepEqual(cleanPatch({ items }), { items: result });
    assert.deepEqual(uniqueItems(result), result);
  }
});

test("malformed references and invalid edits fail explicitly, empty lists and last day zero survive", () => {
  const word = fixture("set").items[0];
  for (const bad of [{ level: 0 }, { level: 8 }, { vocabId: 0 }, { vocabId: 1.5 }, { status: "constructor" }, { status: ["learnt"] }])
    assert.throws(() => cleanPatch({ items: [word, { ...word, ...bad } as VocabItem] }), /invalid/);
  assert.throws(() => cleanPatch({ lastDeckPage: -1 }));
  assert.throws(() => cleanPatch({ subsetSize: 0 }));
  assert.throws(() => setName("  "));
  assert.throws(() => setName("中".repeat(101)));
  assert.equal(setName("  新词  "), "新词");
  assert.deepEqual(cleanPatch({ items: [], lastDeckPage: 0 }), { items: [], lastDeckPage: 0 });
  assert.equal(dateMillis("2026-10-01T01:00:00.000Z"), Date.UTC(2026, 9, 1, 1));
  assert.equal(dateMillis(null), 0);
});

test("cache offers transient offline reads only, never masks an invalidated account or deletion", async () => {
  const values: string[] = [];
  const cache = async () => "old";
  const fail = (code: string) => async () => { throw Object.assign(new Error(code), { code }); };
  const onCached = (value: string) => values.push(value);
  assert.equal(await cachedRead(cache, async () => "new", onCached), "new");
  assert.deepEqual(values, ["old"]);
  assert.equal(await cachedRead(cache, fail("unavailable"), onCached), "old");
  assert.equal(await cachedRead(fail("cache-failed"), async () => "new", onCached), "new");
  for (const code of ["permission-denied", "unauthenticated", "not-found", "corrupt"])
    await assert.rejects(cachedRead(cache, fail(code), onCached), { code });
});

test("idle teardown never writes, debounce flushes latest once even across repeated lifecycle events", async () => {
  const results: string[] = [];
  const queue = createAutosave(() => {});
  await queue.flush();
  assert.deepEqual(results, []);
  queue.schedule(async () => { results.push("stale"); }, 5000);
  queue.schedule(async () => { results.push("latest"); }, 5000);
  await Promise.all([queue.flush(), queue.flush(), queue.flush()]);
  assert.deepEqual(results, ["latest"]);
});

test("late save errors cannot supersede newer success, retry only writes the latest failed change", async () => {
  const reports: string[] = [];
  const queue = createAutosave((status, error) => reports.push(error ?? status));
  const older = Promise.withResolvers<void>();
  queue.schedule(() => older.promise, 0);
  const earlyWrite = queue.flush();
  queue.schedule(async () => {}, 0);
  await queue.flush();
  older.reject(new Error("stale failure"));
  await earlyWrite;
  assert.equal(reports.at(-1), "saved");
  assert.equal(reports.includes("stale failure"), false);
  let calls = 0;
  queue.schedule(async () => { if (!calls++) throw new Error("try again"); }, 0);
  await queue.flush();
  assert.equal(reports.at(-1), "try again");
  await queue.flush();
  await queue.flush();
  assert.equal(reports.at(-1), "saved");
  assert.equal(calls, 2);
});
