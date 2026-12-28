import type { VocabItem } from "../types";
import { keyOf } from "./study.ts";

/**
 * Replay one local edit against the latest transaction snapshot. Each input
 * already has unique (level, vocabId) keys. Deletions win from either side.
 * A changed local label wins a same-word conflict, but merely adding a word
 * as Unlearned must not undo progress if another device added it first.
 */
export function mergeStudy(
  before: VocabItem[], local: VocabItem[], remote: VocabItem[]
): VocabItem[] {
  const original = new Map(before.map((item) => [keyOf(item), item]));
  const current = new Map(remote.map((item) => [keyOf(item), item]));
  const edits = new Map(local.map((item) => [keyOf(item), item]));

  // A skip or restore moves one word, not every word after it. Treat such
  // moves like insertions, anchored to the next surviving local neighbour.
  const insertBefore = new Map<string, VocabItem[]>();
  const retained: string[] = [];
  let pending: VocabItem[] = [];
  for (const [key, item] of edits) {
    const old = original.get(key);
    const latest = current.get(key);
    if (!latest) {
      if (!old) pending.push(item);
      continue;
    }
    const changed = old ? old.status !== item.status : item.status !== "unlearned";
    if (changed && latest.status !== item.status) {
      current.set(key, { ...latest, status: item.status });
    }
    if (old && (old.status === "skipped") !== (item.status === "skipped")) {
      pending.push(current.get(key)!);
      continue;
    }
    if (pending.length) {
      insertBefore.set(key, pending);
      pending = [];
    }
    if (old) retained.push(key);
  }

  // Reorder only slots affected by a local drag or shuffle. Untouched slots
  // keep the remote order, including remote insertions and disjoint drags.
  const shared = new Set(retained);
  const priorOrder = [...original.keys()].filter((key) => shared.has(key));
  const moved = retained.filter((key, i) => priorOrder[i] !== key);
  const movedKeys = new Set(moved);
  const result: VocabItem[] = [];
  let cursor = 0;
  for (const key of current.keys()) {
    if (original.has(key) && !shared.has(key)) continue;
    const id = movedKeys.has(key) ? moved[cursor++] : key;
    const added = insertBefore.get(id);
    if (added) result.push(...added);
    result.push(current.get(id)!);
  }
  result.push(...pending);
  return result.length === remote.length && result.every((item, i) => item === remote[i])
    ? remote : result;
}
