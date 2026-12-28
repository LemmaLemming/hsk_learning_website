import { test } from "node:test";
import assert from "node:assert/strict";
import type { VocabItem, VocabStatus } from "../src/types/index.ts";
import { mergeStudy } from "../src/utils/mergeStudy.ts";
import { keyOf, labelWord, startStudy } from "../src/utils/study.ts";

const word = (vocabId: number, status: VocabStatus = "unlearned", level = 1): VocabItem =>
  ({ level, vocabId, status });
const a = word(1), b = word(2), c = word(3), d = word(4), e = word(5);

test("Independent labels, including equal word IDs in different levels, both persist", () => {
  const before = [a, word(1, "unlearned", 2), c];
  const local = labelWord(before, "1:1", "learnt");
  const remote = labelWord(before, "2:1", "learnt");
  assert.deepEqual(mergeStudy(before, local, remote), [word(1, "learnt"), word(1, "learnt", 2), c]);
});

test("Every concurrent status combination preserves remote progress unless edited locally", () => {
  const statuses: VocabStatus[] = ["unlearned", "learnt", "skipped"];
  for (const old of statuses) for (const local of statuses) for (const remote of statuses) {
    const result = mergeStudy([word(1, old)], [word(1, local)], [word(1, remote)]);
    assert.deepEqual(result, [word(1, old === local ? remote : local)]);
  }
});

test("Deletions beat stale progress updates in both directions, even on a retry", () => {
  const before = [a, b, c];
  const local = [word(1, "learnt"), c, d];
  const remote = [word(2, "learnt"), c, e];
  const merged = mergeStudy(before, local, remote);
  assert.deepEqual(merged, [c, e, d]);
  assert.deepEqual(mergeStudy(before, local, merged), merged);
  assert.deepEqual(mergeStudy(before, local, []), [d]);
  assert.deepEqual(mergeStudy(before, [], remote), [e]);
});

test("Concurrent additions deduplicate without resetting the word learnt on another device", () => {
  const remote = [word(2, "learnt"), a, c];
  assert.equal(mergeStudy([a], [a, b], remote), remote);
  assert.deepEqual(mergeStudy([a], [a, word(2, "learnt")], [a, b]), [a, word(2, "learnt")]);
  assert.deepEqual(mergeStudy([a, b], [a, d, b, e], [a, c, b]), [a, c, d, b, e]);
});

test("Skip and restore retain remote order, additions, and remote labels", () => {
  const before = [a, b, c, word(4, "skipped")];
  const remote = [c, word(2, "learnt"), a, word(4, "skipped"), e];
  const local = labelWord(labelWord(before, "1:1", "skipped"), "1:4", "unlearned");
  const merged = mergeStudy(before, local, remote);
  assert.deepEqual(merged, [c, word(2, "learnt"), e, word(1, "skipped"), d]);
  assert.deepEqual(startStudy(merged, 2, "all").pages, [["1:3", "1:2"], ["1:5", "1:4"]]);
});

test("Shuffle and disjoint reorders preserve remote-only slots and unrelated progress", () => {
  const before = [a, b, c, d];
  const remote = [a, e, word(2, "learnt"), d, c];
  assert.deepEqual(mergeStudy(before, [b, a, c, d], remote), [word(2, "learnt"), e, a, d, c]);
  assert.deepEqual(mergeStudy(before, [d, c, b, a], remote), [d, e, c, word(2, "learnt"), a]);
  assert.deepEqual(mergeStudy(before, [d, c, b, a], [a, e, b, d]), [d, e, b, a]);
  assert.equal(mergeStudy(before, [...before], remote), remote);
});

test("Local edits reproduce exactly against unchanged remote and never mutate frozen input", () => {
  const before = [a, b, c];
  const local = [word(3, "skipped"), word(4, "learnt"), b, a, e];
  for (const list of [before, local]) {
    list.forEach((item) => Object.freeze(item));
    Object.freeze(list);
  }
  assert.deepEqual(mergeStudy(before, local, before), local);
  assert.equal(mergeStudy(before, local, local), local);
});

test("All distinct orders and memberships on three original words, plus two possible additions", () => {
  const before = [a, b, c];
  function permutations(words: VocabItem[]): VocabItem[][] {
    return [[], ...words.flatMap((item) =>
      permutations(words.filter((other) => item !== other)).map((rest) => [item, ...rest]))];
  }
  for (const local of permutations([...before, d])) {
    assert.deepEqual(mergeStudy(before, local, before), local);
    for (const remote of permutations([...before, e])) {
      const merged = mergeStudy(before, local, remote);
      const expected = before.filter((item) => local.includes(item) && remote.includes(item));
      if (local.includes(d)) expected.push(d);
      if (remote.includes(e)) expected.push(e);
      assert.deepEqual(merged.map(keyOf).sort(), expected.map(keyOf).sort());
      assert.deepEqual(mergeStudy(before, local, merged), merged);
    }
  }
});
