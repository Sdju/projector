/** Inserts `from` next to `to` in a list of ids. Same-id or unknown target is a no-op. */
export function placeId(
  ids: readonly string[],
  from: string,
  to: string,
  after: boolean,
): string[] | undefined {
  if (from === to) return undefined;
  const next = ids.filter((id) => id !== from);
  const at = next.indexOf(to);
  if (at < 0) return undefined;
  next.splice(at + (after ? 1 : 0), 0, from);
  return next;
}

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
