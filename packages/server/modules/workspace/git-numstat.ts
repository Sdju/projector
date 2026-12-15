/** `--numstat -z` emits `add\tdel\tpath`, or `add\tdel\t\0old\0new` for a rename. */
export interface Numstat {
  additions?: number;
  deletions?: number;
  binary?: boolean;
}

export function parseNumstat(raw: string) {
  const result = new Map<string, Numstat>();
  const tokens = raw.split("\0");
  for (let index = 0; index < tokens.length;) {
    const token = tokens[index++];
    if (!token) continue;
    const [additions = "", deletions = "", inlinePath = ""] = token.split("\t");
    let path = inlinePath;
    if (!path) {
      index++;
      path = tokens[index++] ?? "";
    }
    if (!path) continue;
    const binary = additions === "-" || deletions === "-";
    result.set(
      path,
      binary
        ? { binary: true }
        : { additions: Number(additions) || 0, deletions: Number(deletions) || 0 },
    );
  }
  return result;
}
