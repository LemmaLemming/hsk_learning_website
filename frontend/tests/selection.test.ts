import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getVocabById, LEVEL_WORD_COUNTS, LEVELS, loadLevel, loadLevels,
} from "../src/services/vocabLoader";
import {
  filterWords, getCandidates, isChosen, selectWords, selectedItems, toggleLevel,
  type Selection, type Vocabulary,
} from "../src/utils/vocabSelection";
import { uniqueItems } from "../src/services/setData";

const files: Vocabulary = new Map(LEVELS.map((level) => [
  level, JSON.parse(readFileSync(new URL(`../public/data/${level}.min.json`, import.meta.url), "utf8")),
]));

const candidates = (selection: Selection) => getCandidates([...selection.keys()], files);
const items = (selection: Selection) => selectedItems(selection, candidates(selection));

test("all 127 nonempty combinations round-trip across the seven bundled levels", () => {
  for (let mask = 1; mask < 128; ++mask) {
    const levels = LEVELS.filter((level) => mask & 1 << (level - 1));
    const selected = levels.reduce((selection, level) =>
      toggleLevel(selection, level, LEVEL_WORD_COUNTS[level]), new Map() as Selection);
    const words = items(selected);
    assert.equal(words.length, levels.reduce((sum, level) => sum + LEVEL_WORD_COUNTS[level], 0));
    assert.deepEqual(uniqueItems(words), words);
    assert.ok(words.every((word) => word.status === "unlearned"));
  }
  assert.equal(getCandidates(LEVELS, files).length, 10057);
});

test("browse-only selections create a set and survive every other level being turned on and off", () => {
  for (const level of LEVELS) {
    const three = getCandidates([level], files).slice(0, 3);
    const chosen = selectWords(new Map(), files, three, true);
    assert.equal(chosen.size, 1);
    assert.deepEqual(items(chosen).map((item) => item.vocabId), three.map((word) => word.entry.id));
    for (const second of LEVELS.filter((n) => n !== level)) {
      const add = toggleLevel(chosen, second, LEVEL_WORD_COUNTS[second]);
      assert.equal(items(add).length, 3 + LEVEL_WORD_COUNTS[second]);
      assert.deepEqual(items(toggleLevel(add, second, LEVEL_WORD_COUNTS[second])), items(chosen));
    }
    const full = toggleLevel(chosen, level, LEVEL_WORD_COUNTS[level]);
    assert.equal(items(full).length, LEVEL_WORD_COUNTS[level]);
    const reduced = selectWords(full, files, three, false);
    assert.equal(items(reduced).length, LEVEL_WORD_COUNTS[level] - three.length);
    assert.equal(items(full).length, LEVEL_WORD_COUNTS[level]);
    assert.deepEqual(items(toggleLevel(full, level, LEVEL_WORD_COUNTS[level])), []);
  }
});

test("filter actions affect all matching pages only, including mixed level selections", () => {
  const all = new Map(LEVELS.map((level) => [level, "all" as const]));
  const matches = filterWords(candidates(all), "sh");
  assert.ok(matches.length > 100);
  const reduced = selectWords(all, files, matches, false);
  assert.equal(items(reduced).length, 10057 - matches.length);
  for (const { level, entry } of matches) assert.equal(isChosen(reduced, level, entry.id), false);
  const restored = selectWords(reduced, files, matches, true);
  assert.deepEqual(items(restored), items(all));
  const cleared = selectWords(all, files, candidates(all), false);
  assert.equal(items(cleared).length, 0);
  assert.equal(candidates(cleared).length, 10057);
  assert.equal(items(selectWords(cleared, files, matches, true)).length, matches.length);
});

test("add excludes existing keys, even if an item was selected before the set changed", () => {
  const selected = selectWords(new Map(), files, getCandidates([1, 2], files), true);
  const keys = new Set(["1:1", "1:2", "2:295"]);
  const words = selectedItems(selected, getCandidates([1, 2], files, keys));
  assert.equal(words.length, 488);
  assert.ok(!words.some((w) => keys.has(`${w.level}:${w.vocabId}`)));
});

test("search matches traditional, simplified, accent-free, tone and numeric pinyin", () => {
  const rows = getCandidates([1], files);
  for (const term of ["愛", "爱", "ài", "ai", " AI ", "ai4"])
    assert.ok(filterWords(rows, term).some((row) => row.entry.id === 1));
  assert.deepEqual(filterWords(rows, "nonexistent"), []);
});

test("concurrent level requests coalesce, stale maps stay isolated, failure is retryable", async (context) => {
  const calls: Record<string, number> = {};
  context.mock.method(globalThis, "fetch", async (url: string) => {
    calls[url] = (calls[url] ?? 0) + 1;
    const level = Number(url.match(/(\d+)\.min\.json/)?.[1]);
    if (level === 2 && calls[url] === 1) return new Response("offline", { status: 503 });
    if (level === 3 && calls[url] === 1) return Response.json([]);
    return Response.json(files.get(level));
  });
  await assert.rejects(loadLevel(8), /Unknown/);
  await assert.rejects(loadLevel(2), /503/);
  await assert.rejects(loadLevel(3), /incomplete/);
  const [first, second] = await Promise.all([loadLevels([1, 1]), loadLevels([2, 1])]);
  assert.equal(calls["/data/1.min.json"], 1);
  assert.deepEqual([...first.keys()], [1]);
  assert.deepEqual([...second.keys()], [2, 1]);
  assert.strictEqual(first.get(1), second.get(1));
  assert.deepEqual(await loadLevel(3), files.get(3));
  assert.equal(getVocabById(1, 1)?.s, "爱");
  assert.equal(getVocabById(1, 295), undefined);
  assert.equal(getVocabById(2, 295)?.s, "啊");
});
