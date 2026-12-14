/**
 * Applies a (possibly partial) permutation: ids that occur in `items` take that relative order,
 * everything else keeps its place. Unknown and duplicate ids are ignored.
 */
export function reorderByIds<T>(
  items: readonly T[],
  ids: readonly string[],
  idOf: (item: T) => string,
): T[] {
  const known = new Set(items.map(idOf));
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!known.has(id) || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  if (!unique.length) return [...items];
  const byId = new Map(items.map((item) => [idOf(item), item]));
  let index = 0;
  return items.map((item) => (seen.has(idOf(item)) ? byId.get(unique[index++])! : item));
}

/** String ids from a request body; non-strings are skipped. */
export function roleIdsOf(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("Укажите ids ролей");
  return value.filter((id): id is string => typeof id === "string" && id.trim().length > 0);
}
