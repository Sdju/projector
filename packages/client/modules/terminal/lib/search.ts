import { ref, watch } from "vue";
import type { Terminal } from "@xterm/xterm";

export interface TerminalSearchMatch {
  /** 0-based buffer row for xterm `select` / `scrollToLine`. */
  row: number;
  /** 1-based line number for display and agent results. */
  line: number;
  /** 0-based start column in the line. */
  column: number;
  /** Character length of the match. */
  length: number;
  /** Trimmed snippet of the matched line. */
  text: string;
}

export interface TerminalSearchOptions {
  caseSensitive?: boolean;
  limit?: number;
}

const DEFAULT_LIMIT = 500;

/** Finds all non-overlapping occurrences of `query` across buffer lines without touching the PTY. */
export function searchTerminalLines(
  lines: readonly string[],
  query: string,
  options: TerminalSearchOptions = {},
): TerminalSearchMatch[] {
  if (!query) return [];
  const limit = Math.max(1, options.limit ?? DEFAULT_LIMIT);
  const needle = options.caseSensitive ? query : query.toLowerCase();
  const matches: TerminalSearchMatch[] = [];
  for (let row = 0; row < lines.length; row++) {
    const raw = lines[row] ?? "";
    if (!raw) continue;
    const haystack = options.caseSensitive ? raw : raw.toLowerCase();
    let offset = 0;
    while (offset <= haystack.length - needle.length) {
      const column = haystack.indexOf(needle, offset);
      if (column < 0) break;
      matches.push({
        row,
        line: row + 1,
        column,
        length: query.length,
        text: raw.trim().slice(0, 200),
      });
      if (matches.length >= limit) return matches;
      offset = column + Math.max(1, needle.length);
    }
  }
  return matches;
}

/** Reads every line currently stored in xterm's active scrollback + viewport buffer. */
export function readTerminalLines(terminal: Terminal): string[] {
  const buffer = terminal.buffer.active;
  const lines: string[] = [];
  for (let row = 0; row < buffer.length; row++) {
    lines.push(buffer.getLine(row)?.translateToString(true) ?? "");
  }
  return lines;
}

/** Reactive scrollback search controller for one xterm instance. */
export function useTerminalSearch(getTerminal: () => Terminal | undefined) {
  const open = ref(false);
  const query = ref("");
  const caseSensitive = ref(false);
  const matches = ref<TerminalSearchMatch[]>([]);
  const activeIndex = ref(-1);

  function selectMatch(index: number): TerminalSearchMatch | null {
    const term = getTerminal();
    const list = matches.value;
    if (!term || !list.length) {
      activeIndex.value = -1;
      return null;
    }
    const wrapped = ((index % list.length) + list.length) % list.length;
    activeIndex.value = wrapped;
    const match = list[wrapped]!;
    term.scrollToLine(Math.max(0, match.row - 2));
    term.select(match.column, match.row, match.length);
    return match;
  }

  function runSearch(
    nextQuery = query.value,
    options: TerminalSearchOptions & { select?: boolean } = {},
  ) {
    const term = getTerminal();
    query.value = nextQuery;
    if (options.caseSensitive !== undefined) caseSensitive.value = options.caseSensitive;
    if (!term || !nextQuery) {
      matches.value = [];
      activeIndex.value = -1;
      term?.clearSelection();
      return { query: nextQuery, total: 0, activeIndex: -1, matches: [] as TerminalSearchMatch[] };
    }
    const found = searchTerminalLines(readTerminalLines(term), nextQuery, {
      caseSensitive: caseSensitive.value,
      limit: options.limit,
    });
    matches.value = found;
    if (found.length && options.select !== false) {
      // Jump to the match closest to the bottom (most recent output) first.
      selectMatch(found.length - 1);
    } else {
      activeIndex.value = -1;
      if (!found.length) term.clearSelection();
    }
    return {
      query: nextQuery,
      total: found.length,
      activeIndex: activeIndex.value,
      matches: found,
    };
  }

  function openSearch(): void {
    open.value = true;
    if (query.value) runSearch(query.value);
  }

  function closeSearch(): void {
    open.value = false;
    matches.value = [];
    activeIndex.value = -1;
    getTerminal()?.clearSelection();
  }

  function next(): TerminalSearchMatch | null {
    if (!query.value) return null;
    if (!matches.value.length) runSearch(query.value);
    return selectMatch(activeIndex.value + 1);
  }

  function prev(): TerminalSearchMatch | null {
    if (!query.value) return null;
    if (!matches.value.length) runSearch(query.value);
    return selectMatch(activeIndex.value - 1);
  }

  watch([query, caseSensitive], () => {
    if (open.value) runSearch(query.value);
  });

  return {
    open,
    query,
    caseSensitive,
    matches,
    activeIndex,
    openSearch,
    closeSearch,
    runSearch,
    next,
    prev,
  };
}
