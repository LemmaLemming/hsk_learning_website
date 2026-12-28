import type { VocabEntry, VocabItem } from "../types";

export interface EntryRef {
  level: number;
  entry: VocabEntry;
}

// Whole-level choices are valid before the file loads. A subset is explicit,
// so a later load or changing a different level cannot reset manual edits.
export type Selection = Map<number, "all" | Set<number>>;
export type Vocabulary = Map<number, VocabEntry[]>;

export function isChosen(selection: Selection, level: number, id: number) {
  const choice = selection.get(level);
  return choice === "all" || !!choice?.has(id);
}

export function toggleLevel(selection: Selection, level: number, count: number) {
  const next = new Map(selection);
  const choice = next.get(level);
  if (choice === "all" || choice?.size === count) next.delete(level);
  else next.set(level, "all");
  return next;
}

export function selectWords(
  selection: Selection, data: Vocabulary, words: EntryRef[], include: boolean
) {
  const next = new Map(selection);
  const changed = new Map<number, Set<number>>();
  for (const { level, entry } of words) {
    let choice = changed.get(level);
    if (!choice) {
      const previous = selection.get(level);
      choice = new Set(previous === "all" ? data.get(level)?.map((e) => e.id) : previous);
      next.set(level, choice);
      changed.set(level, choice);
    }
    if (include) choice.add(entry.id);
    else choice.delete(entry.id);
  }
  return next;
}

export function getCandidates(levels: number[], data: Vocabulary, existing?: Set<string>) {
  const words: EntryRef[] = [];
  for (const level of levels)
    for (const entry of data.get(level) ?? [])
      if (!existing?.has(`${level}:${entry.id}`)) words.push({ level, entry });
  return words;
}

export function selectedItems(selection: Selection, candidates: EntryRef[]) {
  const items: VocabItem[] = [];
  for (const { level, entry } of candidates)
    if (isChosen(selection, level, entry.id))
      items.push({ level, vocabId: entry.id, status: "unlearned" });
  return items;
}

function plain(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f\s]/g, "");
}

export function filterWords(words: EntryRef[], query: string) {
  const q = plain(query);
  if (!q) return words;
  return words.filter(({ entry }) =>
    entry.s.includes(q) || entry.f?.some((form) =>
      form.t?.includes(q) || plain(form.i?.y ?? "").includes(q) || plain(form.i?.n ?? "").includes(q)
    )
  );
}
