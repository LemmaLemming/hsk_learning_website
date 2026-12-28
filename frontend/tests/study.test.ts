import { test } from "node:test";
import assert from "node:assert/strict";
import type { VocabItem, VocabStatus } from "../src/types/index.ts";
import {
  clampPage, daysLearntInfo, gradeWord, keyOf, labelWord, movePage,
  parseDeckSize, reorderPage, repeatPage, startStudy,
  type StatusFilter, type StudyRound,
} from "../src/utils/study.ts";

const statuses: VocabStatus[] = ["unlearned", "learnt", "skipped"];
const filters: StatusFilter[] = ["all", ...statuses];
const words = (...labels: VocabStatus[]): VocabItem[] => labels.map((status, i) => ({
  level: i % 2 + 1, vocabId: Math.floor(i / 2) + 1, status,
}));
const unlearned = (n: number) => words(...Array(n).fill("unlearned"));
const ids = (items: VocabItem[]) => items.map(keyOf);

test("Learnt → Learnt advances every review card exactly once without updating the set", () => {
  const items = words("learnt", "learnt", "learnt");
  let round = startStudy(items, 2, "learnt");
  for (const key of ["1:1", "2:1"]) {
    const next = gradeWord(items, round, key, "learnt");
    assert.equal(next.items, items);
    round = next.round;
  }
  assert.deepEqual(round.queue, []);
  const redo = repeatPage(items, round);
  assert.equal(redo.items, items);
  assert.deepEqual(redo.round.queue, ["1:1", "2:1"]);
  const last = movePage(items, round, 1);
  const final = gradeWord(items, last, "1:2", "learnt");
  assert.equal(final.items, items);
  assert.deepEqual(final.round.queue, []);
  assert.deepEqual(repeatPage(items, final.round).round.queue, ["1:2"]);
});

test("One-card deck: Skip pulls the next word before checking for an empty queue", () => {
  let items = unlearned(3);
  let round = startStudy(items, 1, "all");
  for (const key of ["1:1", "2:1", "1:2"]) {
    assert.deepEqual(round.queue, [key]);
    ({ round, items } = gradeWord(items, round, key, "skipped"));
  }
  assert.deepEqual(round.queue, []);
  assert.deepEqual(round.pages, [[]]); // Completed round awaiting dismissal
  assert.equal(repeatPage(items, round).items, items);
  assert.deepEqual(startStudy(items, 1, "all").pages, []); // Empty after reopening
  assert.deepEqual(startStudy(items, 3, "skipped").queue, ["1:1", "2:1", "1:2"]);
  assert.deepEqual(daysLearntInfo(items, 1), { done: 0, total: 0 });
});

test("Not Learnt cycles to the back and reappears after recall, Skip cascades across pages", () => {
  let items = unlearned(9);
  let round = startStudy(items, 2, "all", 1);
  ({ round, items } = gradeWord(items, round, "1:2", "unlearned"));
  assert.deepEqual(round.queue, ["2:2", "1:2"]);
  ({ round, items } = gradeWord(items, round, "2:2", "learnt"));
  ({ round, items } = gradeWord(items, round, "1:2", "skipped"));
  assert.deepEqual(round.queue, ["1:3"]);
  assert.deepEqual(round.pages, [["1:1", "2:1"], ["2:2", "1:3"], ["2:3", "1:4"], ["2:4", "1:5"]]);
  assert.deepEqual(round.pages, startStudy(items, 2, "all").pages);
  ({ round, items } = gradeWord(items, round, "1:3", "learnt"));
  assert.deepEqual(daysLearntInfo(items, 2), { done: 1, total: 4 });
  assert.equal(repeatPage(items, round).items, items);
});

test("Filtered pages keep membership after changing labels and never skip an unseen page", () => {
  let items = unlearned(6);
  let round = startStudy(items, 2, "unlearned");
  ({ items, round } = gradeWord(items, round, "2:1", "learnt"));
  assert.deepEqual(round.queue, ["1:1"]);
  ({ items, round } = gradeWord(items, round, "1:1", "skipped"));
  assert.deepEqual(round.queue, ["1:2"]);
  ({ items, round } = gradeWord(items, round, "1:2", "learnt"));
  assert.deepEqual(round.queue, []);
  const redo = repeatPage(items, round);
  assert.deepEqual(redo.round.queue, ["2:1", "1:2"]);
  assert.deepEqual(redo.items.filter((item) => item.status === "skipped").map(keyOf), ["1:1"]);
  assert.deepEqual(redo.items.filter((item) => item.status === "learnt"), []);
  round = movePage(items, round, 1);
  assert.deepEqual(round.queue, ["2:2", "1:3"]);
  assert.deepEqual(movePage(items, round, 1).queue, ["2:3"]);
});

test("Changing a reviewed status updates only the labelled word and keeps other learnt days stable", () => {
  let items = words("learnt", "skipped", "learnt", "skipped", "learnt", "skipped");
  const old = startStudy(items, 2, "all");
  let round = startStudy(items, 2, "skipped");
  ({ round, items } = gradeWord(items, round, "2:1", "unlearned"));
  assert.deepEqual(round.queue, ["2:2"]);
  assert.deepEqual(startStudy(items, 2, "all").pages[0], old.pages[0]);
  ({ round, items } = gradeWord(items, round, "2:2", "skipped"));
  assert.deepEqual(round.queue, []);
  assert.deepEqual(repeatPage(items, round).round.queue, ["2:2"]);
  assert.deepEqual(movePage(items, round, 1).queue, ["2:3"]);
  assert.deepEqual(daysLearntInfo(items, 2), { done: 1, total: 2 });
  round = startStudy(items, 2, "learnt");
  ({ round, items } = gradeWord(items, round, "1:1", "unlearned"));
  ({ round, items } = gradeWord(items, round, "1:2", "skipped"));
  assert.deepEqual(round.queue, []);
  assert.deepEqual(repeatPage(items, round).round.queue, []);
  assert.deepEqual(movePage(items, round, 1).queue, ["1:3"]);
});

test("Duplicate grade events and out-of-scope keys have no effect", () => {
  const items = unlearned(4);
  const done = gradeWord(items, startStudy(items, 2, "all"), "1:1", "learnt");
  for (const key of ["1:1", "1:2", "9:1"]) {
    const next = gradeWord(done.items, done.round, key, "skipped");
    assert.equal(next.items, done.items);
    assert.equal(next.round, done.round);
  }
  assert.equal(labelWord(items, "7:123", "learnt"), items);
});

test("Deck size, saved page and dashboard boundaries include partial days and exclude skipped words", () => {
  for (const input of ["", " ", "0", "-1", "1e2", "1.5", "5.0", "101", "12x"]) {
    assert.equal(parseDeckSize(input), null);
  }
  for (let n = 1; n <= 100; n++) assert.equal(parseDeckSize(String(n)), n);
  for (const invalid of [-1, 0.5, NaN, Infinity]) assert.equal(clampPage(invalid, 5), 0);
  assert.equal(clampPage(99, 0), 0);
  assert.equal(clampPage(99, 5), 4);
  const items = words("learnt", "skipped", "learnt", "learnt");
  assert.deepEqual(daysLearntInfo(items, 2), { done: 2, total: 2 });
  assert.equal(daysLearntInfo(items, null), null);
  assert.deepEqual(startStudy(items, 2, "all", 999).queue, ["2:2"]);
  assert.throws(() => startStudy(items, 0, "all"), RangeError);
});

test("List reordering moves only the visible slots on a filtered page", () => {
  const items = unlearned(8);
  const visible = ["2:2", "2:3", "2:4"];
  const moved = reorderPage(items, visible, 2, 0);
  assert.deepEqual(ids(moved), ["1:1", "2:1", "1:2", "2:4", "1:3", "2:2", "1:4", "2:3"]);
  assert.equal(reorderPage(items, visible, 0, 0), items);
  assert.equal(reorderPage(items, visible, 0, 3), items);
  assert.equal(reorderPage(items, [...visible].reverse(), 0, 1), items);
});

// Exhaustively visit small mixed sets. Each grade may target any queue
// position after browsing. Branch into all possible second ratings too.
test("Every status, filter, page, cursor and pair of grades on three-card sets", (t) => {
  let transitions = 0;
  function visit(items: VocabItem[], round: StudyRound, depth: number) {
    const original = JSON.stringify({ items, round });
    const { filter, pages, page, queue } = round;
    for (const key of queue) {
      const before = items.find((item) => keyOf(item) === key)!;
      for (const status of statuses) {
        const next = gradeWord(items, round, key, status);
        transitions++;
        assert.equal(JSON.stringify({ items, round }), original);
        if (before.status === status) assert.equal(next.items, items);
        assert.deepEqual(ids(next.items).sort(), ids(items).sort());
        for (const item of next.items) {
          const id = keyOf(item);
          const previous = items.find((old) => keyOf(old) === id)!;
          assert.equal(item.status, id === key ? status : previous.status);
        }
        const expected = queue.filter((entry) => entry !== key);
        if (filter === "all" || filter === "unlearned") {
          if (status === "unlearned") expected.push(key);
          if (status === "skipped" && pages[page + 1]) expected.push(pages[page + 1][0]);
        }
        assert.deepEqual(next.round.queue, expected);
        const members = next.round.pages.flat();
        assert.equal(new Set(members).size, members.length);
        assert.ok(expected.every((id) => next.round.pages[page].includes(id)));
        if (filter === "all") {
          assert.deepEqual(members, ids(next.items.filter((i) => i.status !== "skipped")));
        }
        if (depth > 1) visit(next.items, next.round, depth - 1);
      }
    }
  }
  for (const a of statuses) for (const b of statuses) for (const c of statuses) {
    const items = words(a, b, c);
    for (const filter of filters) for (const size of [1, 2, 3]) {
      const initial = startStudy(items, size, filter);
      for (let page = 0; page < initial.pages.length; page++) {
        visit(items, startStudy(items, size, filter, page), 2);
      }
    }
  }
  t.diagnostic(`${transitions} grade transitions checked`);
  assert.ok(transitions > 3000);
});

test("A large set can skip through 11,092 one-word days without truncation", () => {
  const items = unlearned(11092);
  const round = startStudy(items, 1, "all");
  const next = gradeWord(items, round, "1:1", "skipped");
  assert.equal(next.round.pages.length, 11091);
  assert.deepEqual(next.round.queue, ["2:1"]);
  assert.deepEqual(next.round.pages.at(-1), [keyOf(items.at(-1)!)]);
  assert.equal(next.items.length, items.length);
});

test("Long mixed sessions preserve every word across navigation, filter changes, redo and reload", () => {
  // Deterministic sequence with small decks so both page boundaries and
  // mid-page actions are frequent. Rebuild from the document on each reload.
  let state = 20261005;
  const pick = (count: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * count);
  };
  for (let size = 1; size <= 6; size++) {
    let items = words(...Array.from({ length: 13 }, () => statuses[pick(3)]));
    const initial = ids(items).sort();
    let round = startStudy(items, size, "all");
    for (let step = 0; step < 1200; step++) {
      const action = pick(10);
      if (action === 0 || !round.pages.length) {
        round = startStudy(items, size, filters[pick(4)], pick(15));
      } else if (action === 1 || action === 2) {
        round = movePage(items, round, action === 1 ? -1 : 1);
      } else if (!round.queue.length) {
        if (action === 3) ({ items, round } = repeatPage(items, round));
        else round = startStudy(items, size, filters[pick(4)]);
      } else {
        const key = round.queue[pick(round.queue.length)];
        ({ items, round } = gradeWord(items, round, key, statuses[pick(3)]));
      }

      assert.deepEqual(ids(items).sort(), initial);
      const members = round.pages.flat();
      assert.equal(new Set(members).size, members.length);
      assert.equal(new Set(round.queue).size, round.queue.length);
      assert.ok(round.queue.every((key) => round.pages[round.page].includes(key)));
      assert.ok(round.pages.every((page) => page.length <= size));
      if (round.filter === "unlearned") {
        const pending = new Set(ids(items.filter((item) => item.status === "unlearned")));
        const pendingPages = round.pages.map((page, i) => i === round.page ? round.queue : page);
        assert.deepEqual(new Set(pendingPages.flat()), pending);
      } else {
        const eligible = items.filter((item) =>
          round.filter === "all" ? item.status !== "skipped" : item.status === round.filter);
        assert.deepEqual(members, ids(eligible));
      }
    }
  }
});
