import type { VocabEntry } from "../types";

export const LEVELS = [1, 2, 3, 4, 5, 6, 7];
export const LEVEL_WORD_COUNTS: Record<number, number> = {
  1: 294, 2: 197, 3: 487, 4: 972, 5: 1547, 6: 1684, 7: 4876,
};

const cache = new Map<number, VocabEntry[]>();
const indexCache = new Map<number, Map<number, VocabEntry>>();
const loading = new Map<number, Promise<VocabEntry[]>>();

async function fetchLevel(level: number) {
  const res = await fetch(`/data/${level}.min.json`);
  if (!res.ok) throw new Error(`Failed to load HSK ${level} (HTTP ${res.status}).`);
  const entries = (await res.json()) as VocabEntry[];
  const index = new Map<number, VocabEntry>();
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (Number.isSafeInteger(entry?.id) && entry.id > 0 && typeof entry.s === "string" && entry.s)
        index.set(entry.id, entry);
    }
  }
  if (index.size !== LEVEL_WORD_COUNTS[level] || index.size !== entries.length)
    throw new Error(`HSK ${level} vocabulary is incomplete. Please retry.`);
  cache.set(level, entries);
  indexCache.set(level, index);
  return entries;
}

export async function loadLevel(level: number): Promise<VocabEntry[]> {
  if (!LEVELS.includes(level)) throw new Error("Unknown HSK level.");
  const cached = cache.get(level);
  if (cached) return cached;
  let pending = loading.get(level);
  if (!pending) {
    pending = fetchLevel(level).finally(() => loading.delete(level));
    loading.set(level, pending);
  }
  return pending;
}

export async function loadLevels(levels: number[]) {
  const unique = [...new Set(levels)];
  // A fresh snapshot lets React detect completion even if the shared cache
  // already contained some of the requested levels.
  return new Map(await Promise.all(unique.map(async (level) =>
    [level, await loadLevel(level)] as const
  )));
}

export function getVocabById(level: number, id: number) {
  return indexCache.get(level)?.get(id);
}

export function getCacheLevel(level: number) {
  return cache.get(level);
}
