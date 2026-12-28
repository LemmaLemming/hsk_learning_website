import type { VocabItem, VocabStatus } from "../types";

export type StatusFilter = VocabStatus | "all";
export const keyOf = (item: Pick<VocabItem, "level" | "vocabId">) =>
  `${item.level}:${item.vocabId}`;

export function clampPage(page: number, pages: number) {
  if (!Number.isSafeInteger(page) || page < 0) return 0;
  return Math.min(page, Math.max(0, pages - 1));
}

export function parseDeckSize(input: string) {
  if (!/^\d+$/.test(input.trim())) return null;
  const n = Number(input);
  return n >= 1 && n <= 100 ? n : null;
}

function activeWords(items: VocabItem[]) {
  return items.filter((item) => item.status !== "skipped");
}

export function daysLearntInfo(items: VocabItem[], size: number | null) {
  if (!size || !Number.isSafeInteger(size) || size < 1) return null;
  const words = activeWords(items);
  let done = 0;
  for (let i = 0; i < words.length; i += size) {
    if (words.slice(i, i + size).every((item) => item.status === "learnt")) done++;
  }
  return { done, total: Math.ceil(words.length / size) };
}

/** Preserve identity for a repeated label. It may advance a local review,
 * but must never reorder the set or schedule a Firestore write. */
export function labelWord(items: VocabItem[], key: string, status: VocabStatus) {
  const index = items.findIndex((item) => keyOf(item) === key);
  if (index < 0 || items[index].status === status) return items;
  const copy = [...items];
  const before = items[index];
  const updated = { ...before, status };
  if (status === "skipped" || before.status === "skipped") {
    // Move skipped and subsequently restored words to the end. Restoring a
    // word from review must not shift every previously completed day.
    copy.splice(index, 1);
    copy.push(updated);
  } else {
    copy[index] = updated;
  }
  return copy;
}

/** Reorder visible slots only, including a filtered page of a larger set. */
export function reorderPage(items: VocabItem[], keys: string[], from: number, to: number) {
  if (from === to || !keys[from] || !keys[to]) return items;
  const visible = new Set(keys);
  const slots = items.flatMap((item, i) => visible.has(keyOf(item)) ? [i] : []);
  if (slots.length !== keys.length ||
      slots.some((index, i) => keyOf(items[index]) !== keys[i])) return items;
  const reordered = slots.map((slot) => items[slot]);
  const [moved] = reordered.splice(from, 1);
  reordered.splice(to, 0, moved);
  const copy = [...items];
  slots.forEach((slot, i) => { copy[slot] = reordered[i]; });
  return copy;
}

// Deck membership and the remaining practice queue are independent. Pages
// snapshot IDs, never stale copies of the saved status. A filtered page must
// not refill with tomorrow's cards just because a word no longer matches.
export interface StudyRound {
  filter: StatusFilter;
  pages: string[][];
  page: number;
  queue: string[];
}

export function startStudy(
  items: VocabItem[], size: number, filter: StatusFilter, requestedPage = 0
): StudyRound {
  if (!Number.isSafeInteger(size) || size < 1) throw new RangeError("Invalid deck size");
  const words = filter === "all"
    ? activeWords(items)
    : items.filter((item) => item.status === filter);
  const pages: string[][] = [];
  for (let i = 0; i < words.length; i += size) {
    pages.push(words.slice(i, i + size).map(keyOf));
  }
  const page = clampPage(requestedPage, pages.length);
  return { filter, pages, page, queue: pages[page] ?? [] };
}

export function gradeWord(
  items: VocabItem[], round: StudyRound, key: string, status: VocabStatus
) {
  const { filter, page } = round;
  if (!round.queue.includes(key)) return { items, round };
  const updated = labelWord(items, key, status);
  const queue = round.queue.filter((word) => word !== key);
  const pages = [...round.pages];
  if (filter === "learnt" || filter === "skipped") {
    // A review label is a single pass, even when the status already matched.
    // Changing the status takes the word out of this filter immediately.
    if (status !== filter) pages[page] = pages[page].filter((word) => word !== key);
  } else if (status === "unlearned") {
    queue.push(key);
  } else if (status === "skipped") {
    // Fill exactly one vacancy, before checking completion. Never re-import
    // words already graded in this round or pull a skipped word back in.
    pages[page] = pages[page].filter((word) => word !== key);
    for (let i = page + 1; i < pages.length; i++) {
      const [first, ...rest] = pages[i];
      if (i === page + 1) queue.push(first);
      pages[i - 1].push(first);
      pages[i] = rest;
    }
    if (pages.length > page + 1 && !pages[pages.length - 1].length) pages.pop();
  }
  return { items: updated, round: { ...round, pages, queue } };
}

/** Remove completed cards from Unlearned only when leaving the page, so
 * the final rating still has its completion dialog and a precise Redo scope. */
export function movePage(items: VocabItem[], round: StudyRound, direction: -1 | 1) {
  const { page, filter } = round;
  let target = page + direction;
  if (!round.pages[target]) return round;
  const pages = [...round.pages];
  if (filter === "unlearned") {
    const pending = new Set(items.filter((item) => item.status === filter).map(keyOf));
    pages[page] = pages[page].filter((key) => pending.has(key));
  }
  if (!pages[page].length) {
    pages.splice(page, 1);
    if (direction > 0) target--;
  }
  return { filter, pages, page: target, queue: pages[target] };
}

/** Normal review never resets progress. Only a deliberate Redo of an
 * Unlearned practice page restores the exact words just completed there. */
export function repeatPage(items: VocabItem[], round: StudyRound) {
  const queue = round.pages[round.page] ?? [];
  if (round.queue.length || !queue.length) return { items, round };
  const keys = new Set(queue);
  const updated = round.filter === "unlearned"
    ? items.map((item) => keys.has(keyOf(item)) ? { ...item, status: "unlearned" as const } : item)
    : items;
  return { items: updated, round: { ...round, queue } };
}
