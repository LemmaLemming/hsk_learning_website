import type { VocabItem, VocabSetDoc, VocabStatus } from "../types";

const progress: Record<VocabStatus, number> = { unlearned: 0, skipped: 1, learnt: 2 };

/** Never let duplicate keys count twice or silently lose a learnt status.
 * Keep first occurrence order, which defines the user's day boundaries.
 */
export function uniqueItems(items: VocabItem[]): VocabItem[] {
  if (!Array.isArray(items)) throw new Error("Missing vocabulary list.");
  const unique = new Map<string, VocabItem>();
  for (const item of items) {
    if (
      !item || !Number.isInteger(item.level) || item.level < 1 || item.level > 7 ||
      !Number.isSafeInteger(item.vocabId) || item.vocabId < 1 ||
      typeof item.status !== "string" || !Object.prototype.hasOwnProperty.call(progress, item.status)
    ) throw new Error("This set contains an invalid word. The original set has been preserved.");
    const key = `${item.level}:${item.vocabId}`;
    const old = unique.get(key);
    if (!old || progress[item.status] > progress[old.status]) unique.set(key, item);
  }
  return [...unique.values()];
}

export function setName(name: string, action: "write" | "read" | "import" = "write") {
  if (typeof name !== "string" || !name.trim())
    throw new Error("Choose a set name between 1 and 100 characters.");
  // 1.0.1 guest sets had no length limit. Keep the original locally, even
  // through edits or an interrupted sync. Only the Firestore copy is capped.
  if (action === "read") return name;
  const value = action === "write" ? name.trim() : name;
  const characters = [...value];
  if (characters.length <= 100) return value;
  if (action === "import") return characters.slice(0, 99).join("") + "…";
  throw new Error("Choose a set name between 1 and 100 characters.");
}

/** Validate all local fields that can prevent an upload before claiming
 * import ownership. Send only the established Firestore fields. */
export function prepareGuestImport(set: VocabSetDoc & { id: string }) {
  const { id, createdAt, updatedAt, shuffled, subsetSize, lastDeckPage, lastAccessedAt } = set;
  if (typeof id !== "string" || !id || id.includes("/") || id === "." || id === ".." ||
      /^__.*__$/.test(id) || new TextEncoder().encode(id).length > 1500 ||
      typeof shuffled !== "boolean" || typeof createdAt !== "string" ||
      !Number.isFinite(Date.parse(createdAt)) ||
      (lastAccessedAt != null && (typeof lastAccessedAt !== "string" || !Number.isFinite(Date.parse(lastAccessedAt)))))
    throw new Error("Invalid guest set details. Your local copy is safe.");
  cleanPatch({ subsetSize, lastDeckPage });
  const items = uniqueItems(set.items).map(({ level, vocabId, status }) => ({ level, vocabId, status }));
  if (items.length > 20_000) throw new Error("This set is too large to sync.");
  return {
    id, name: setName(set.name, "import"), items, createdAt, updatedAt, shuffled,
    subsetSize: subsetSize ?? null, lastDeckPage: lastDeckPage ?? null,
    lastAccessedAt: lastAccessedAt ?? null,
  };
}

export function cleanPatch(fields: Partial<VocabSetDoc>): Partial<VocabSetDoc> {
  const data = { ...fields };
  if ("name" in fields) data.name = setName(fields.name!);
  if ("items" in fields) data.items = uniqueItems(fields.items!);
  const size = fields.subsetSize;
  if (size != null && (!Number.isInteger(size) || size < 1 || size > 10_000))
    throw new Error("Invalid deck size.");
  const page = fields.lastDeckPage;
  if (page != null && (!Number.isSafeInteger(page) || page < 0))
    throw new Error("Invalid deck page.");
  return data;
}

export function dateMillis(date: VocabSetDoc["lastAccessedAt"]) {
  if (!date) return 0;
  if (typeof date === "string") return Date.parse(date) || 0;
  return typeof date.toMillis === "function" ? date.toMillis() : 0;
}

/** Cached data can speed up startup but never masks deletion or a denied read. */
export async function cachedRead<T>(
  cache: () => Promise<T | undefined>,
  read: () => Promise<T>,
  onCached?: (value: T) => void
) {
  let local: T | undefined;
  if (onCached) {
    local = await cache().catch(() => undefined);
    if (local !== undefined) onCached(local);
  }
  try {
    return await read();
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (local !== undefined && (code === "unavailable" || code === "deadline-exceeded"))
      return local;
    throw error;
  }
}
