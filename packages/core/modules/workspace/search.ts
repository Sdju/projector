import type { SearchHit, SearchMatch, SearchOptions } from "./contract.ts";

const WORD_CHAR = /[\p{L}\p{N}_]/u;

function isWholeWord(text: string, start: number, end: number) {
  return !WORD_CHAR.test(text[start - 1] ?? "") && !WORD_CHAR.test(text[end] ?? "");
}

function collectMatches(
  text: string,
  query: string,
  options: SearchOptions,
  limit: number,
  wholeWord: boolean,
): SearchMatch[] {
  const matches: SearchMatch[] = [];
  if (!query || limit <= 0) return matches;
  if (options.regex) {
    const flags = `${options.caseSensitive ? "g" : "gi"}${query.includes("\n") ? "s" : ""}`;
    const expression = new RegExp(query, flags);
    for (const match of text.matchAll(expression)) {
      if (!match[0]) break;
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (wholeWord && !isWholeWord(text, start, end)) continue;
      matches.push({ start, end });
      if (matches.length >= limit) break;
    }
    return matches;
  }
  const haystack = options.caseSensitive ? text : text.toLowerCase();
  const needle = options.caseSensitive ? query : query.toLowerCase();
  let offset = 0;
  while (offset <= haystack.length && matches.length < limit) {
    const start = haystack.indexOf(needle, offset);
    if (start < 0) break;
    const end = start + needle.length;
    if (!wholeWord || isWholeWord(text, start, end)) matches.push({ start, end });
    offset = start + Math.max(needle.length, 1);
  }
  return matches;
}

/** Character offsets of one query in a line; shared by local and remote search adapters. */
export function searchMatches(
  text: string,
  query: string,
  options: SearchOptions = {},
  limit = 20,
): SearchMatch[] {
  return collectMatches(text, query, options, limit, false);
}

/** Matches of `searchMatches` that are whole words when `wholeWord` is set. */
export function wordMatches(
  text: string,
  query: string,
  options: SearchOptions,
  limit = 20,
): SearchMatch[] {
  return collectMatches(text, query, options, limit, Boolean(options.wholeWord));
}

/** Hits of a (possibly multi-line) query in one text, at most `limit`; line/column based. */
export function hitsInBlob(
  path: string,
  content: string,
  query: string,
  options: SearchOptions,
  limit = 5,
): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const match of wordMatches(content, query, options, limit)) {
    const prefix = content.slice(0, match.start);
    const lineStart = prefix.lastIndexOf("\n") + 1;
    const lineEnd = content.indexOf("\n", match.end);
    const text = content.slice(lineStart, lineEnd < 0 ? content.length : lineEnd).slice(0, 500);
    hits.push({
      path,
      line: prefix.split("\n").length,
      column: match.start - lineStart + 1,
      text,
      matches: [
        { start: match.start - lineStart, end: Math.min(match.end - lineStart, text.length) },
      ],
    });
  }
  return hits;
}

/** Hits of a query in the text of one file: one hit per matching line, or per block when the query spans lines. */
export function hitsInText(
  path: string,
  content: string,
  query: string,
  options: SearchOptions,
  limit = 5,
): SearchHit[] {
  if (query.includes("\n")) return hitsInBlob(path, content, query, options, limit);
  const hits: SearchHit[] = [];
  const lines = content.split("\n");
  for (let index = 0; index < lines.length && hits.length < limit; index++) {
    const raw = lines[index]!;
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const matches = wordMatches(line, query, options);
    if (!matches.length) continue;
    const text = line.trimEnd().slice(0, 500);
    hits.push({
      path,
      line: index + 1,
      column: matches[0]!.start + 1,
      text,
      matches: matches
        .filter((match) => match.start < text.length)
        .map((match) => ({ start: match.start, end: Math.min(match.end, text.length) })),
    });
  }
  return hits;
}
