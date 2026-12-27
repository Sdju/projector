/** A range of lines, both ends included and counted from 1. */
export type FileRange = { from: number; to: number };

/** A reference inside a message: a project file or folder, an attached image, a slash command. */
export type MessageChip =
  | { type: "file"; path: string; directory?: boolean; range?: FileRange }
  | { type: "image"; id: string; name: string; mime: string }
  | { type: "command"; name: string };

/** A message as written: text with chips between it. */
export type MessagePart = { type: "text"; text: string } | MessageChip;

/** The text a chip stands for when the message is read as plain text (history, text-only agents). */
export function chipText(chip: MessageChip): string {
  if (chip.type === "file") {
    const path = chip.directory && !chip.path.endsWith("/") ? `${chip.path}/` : chip.path;
    const token = /\s/.test(path) ? `@"${path}"` : `@${path}`;
    return chip.range ? `${token}:${chip.range.from}-${chip.range.to}` : token;
  }
  return chip.type === "command" ? `/${chip.name}` : `[${chip.name}]`;
}

export function messageText(parts: readonly MessagePart[]): string {
  return parts.map((part) => (part.type === "text" ? part.text : chipText(part))).join("");
}

/** Keep mentions in user text only. A chip can itself contain an @name. */
export function mentionText(parts: readonly MessagePart[]): string {
  return parts.map((part) => (part.type === "text" ? part.text : " ")).join("");
}

/** Stable identity of a chip for deduplication: images by id, files/commands by their token. */
export function chipKey(chip: MessageChip): string {
  return chip.type === "image" ? `image:${chip.id}` : `${chip.type}:${chipText(chip)}`;
}

function isFileRange(value: unknown): value is FileRange {
  if (!value || typeof value !== "object") return false;
  const { from, to } = value as Record<string, unknown>;
  return (
    typeof from === "number" &&
    typeof to === "number" &&
    Number.isInteger(from) &&
    Number.isInteger(to) &&
    from >= 1 &&
    to >= from &&
    to <= 10_000_000
  );
}

function parseMessagePart(value: unknown, strict: boolean): MessagePart | undefined {
  if (!value || typeof value !== "object") return undefined;
  const p = value as Record<string, unknown>;
  if (p.type === "text")
    return typeof p.text === "string" ? { type: "text", text: p.text } : undefined;
  if (p.type === "file") {
    if (typeof p.path !== "string" || !p.path) return undefined;
    if (
      strict &&
      ((p.directory !== undefined && typeof p.directory !== "boolean") ||
        (p.range !== undefined && !isFileRange(p.range)))
    )
      return undefined;
    return {
      type: "file",
      path: p.path,
      ...(typeof p.directory === "boolean" ? { directory: p.directory } : {}),
      ...(isFileRange(p.range) ? { range: { from: p.range.from, to: p.range.to } } : {}),
    };
  }
  if (p.type === "image") {
    if (
      typeof p.id !== "string" ||
      !p.id ||
      typeof p.name !== "string" ||
      typeof p.mime !== "string"
    )
      return undefined;
    return { type: "image", id: p.id, name: p.name, mime: p.mime };
  }
  if (p.type === "command")
    return typeof p.name === "string" && p.name ? { type: "command", name: p.name } : undefined;
  return undefined;
}

/** Validates a single message part received from untrusted input or command arguments. */
export const isMessagePart = (value: unknown): value is MessagePart =>
  parseMessagePart(value, true) !== undefined;

/** Filters an unknown list to well-formed message parts (capped at 200 items). */
export function sanitizeMessageParts(
  value: unknown,
  options?: { requireChips?: boolean },
): MessagePart[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const valid = value.flatMap((item) => {
    const cleaned = parseMessagePart(item, false);
    return cleaned ? [cleaned] : [];
  });
  if (!valid.length || (options?.requireChips && !valid.some((part) => part.type !== "text")))
    return undefined;
  return valid.slice(0, 200);
}

const TOKEN_BEFORE = /[\p{L}\p{N}_/\\]/u;
const TOKEN_AFTER = /[\p{L}\p{N}_\-/\\:]/u;

function isJsonEscapeBefore(text: string, idx: number): boolean {
  const ch = text[idx - 1];
  if (idx < 2 || (ch !== "n" && ch !== "r" && ch !== "t")) return false;
  let slashes = 0;
  for (let i = idx - 2; i >= 0 && text[i] === "\\"; i--) slashes++;
  return slashes % 2 === 1;
}

function findTokenAtBoundary(
  text: string,
  token: string,
  from: number,
  checkBoundaries: boolean,
  allowJsonEscapes: boolean,
): { start: number; end: number } | undefined {
  if (!token) return undefined;
  if (!checkBoundaries) {
    const idx = text.indexOf(token, from);
    return idx === -1 ? undefined : { start: idx, end: idx + token.length };
  }
  for (let pos = from; pos <= text.length - token.length;) {
    const idx = text.indexOf(token, pos);
    if (idx === -1) return undefined;
    const before = idx > 0 ? text[idx - 1]! : "";
    const end = idx + token.length;
    const after = text[end] ?? "";
    const afterNext = text[end + 1] ?? "";
    const jsonAfter =
      allowJsonEscapes &&
      after === "\\" &&
      (afterNext === "n" || afterNext === "r" || afterNext === "t" || afterNext === '"');
    const badBefore =
      before !== "" &&
      TOKEN_BEFORE.test(before) &&
      !(allowJsonEscapes && isJsonEscapeBefore(text, idx));
    const badAfter =
      after !== "" &&
      !jsonAfter &&
      (TOKEN_AFTER.test(after) ||
        (after === "." && afterNext !== "" && TOKEN_AFTER.test(afterNext)));
    if (!badBefore && !badAfter) return { start: idx, end };
    pos = idx + 1;
  }
  return undefined;
}

function findChipSpan(
  text: string,
  chip: MessageChip,
  from = 0,
): { start: number; end: number } | undefined {
  const token = chipText(chip);
  const check = chip.type !== "image";
  const escaped = JSON.stringify(token).slice(1, -1);
  const direct = findTokenAtBoundary(text, token, from, check, escaped === token);
  const encoded =
    escaped !== token ? findTokenAtBoundary(text, escaped, from, check, true) : undefined;
  return direct && encoded
    ? direct.start <= encoded.start
      ? direct
      : encoded
    : (direct ?? encoded);
}

/** Keeps unique non-text chips from one or more part lists, preserving order. */
export function dedupeMessageChips(
  ...sources: (readonly MessagePart[] | undefined)[]
): MessageChip[] {
  const seen = new Set<string>();
  const result: MessageChip[] = [];
  for (const list of sources) {
    for (const part of list ?? []) {
      if (part.type === "text") continue;
      const key = chipKey(part);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(part);
    }
  }
  return result;
}

/** Places chips at their token positions in `text`, appending any unmatched explicit chips at the end. */
export function composeMessageParts(
  text: string,
  chips: readonly MessagePart[] | undefined,
): MessagePart[] {
  const unique = dedupeMessageChips(chips);
  if (!unique.length) return text ? [{ type: "text", text }] : [];
  const used = new Set<number>();
  const spans: { start: number; end: number; chip: MessageChip }[] = [];
  const order = unique
    .map((chip, index) => ({ chip, index, len: chipText(chip).length }))
    .sort((a, b) => b.len - a.len || a.index - b.index);
  for (const { chip, index } of order) {
    for (let cursor = 0; cursor < text.length;) {
      const match = findChipSpan(text, chip, cursor);
      if (!match) break;
      if (!spans.some((s) => match.start < s.end && match.end > s.start)) {
        spans.push({ ...match, chip });
        used.add(index);
        if (chip.type === "image") break;
      }
      cursor = match.end;
    }
  }
  spans.sort((a, b) => a.start - b.start);
  const parts: MessagePart[] = [];
  let at = 0;
  for (const span of spans) {
    if (span.start > at) parts.push({ type: "text", text: text.slice(at, span.start) });
    parts.push(span.chip);
    at = span.end;
  }
  if (at < text.length) parts.push({ type: "text", text: text.slice(at) });
  const trailing = unique.filter((_chip, index) => !used.has(index));
  if (trailing.length) {
    if (parts.length) parts.push({ type: "text", text: "\n" });
    trailing.forEach((chip, i) => {
      if (i > 0) parts.push({ type: "text", text: " " });
      parts.push(chip);
    });
  }
  return parts;
}

/** Resolves explicit chips plus any chips from `available` whose text token still appears in `text`. */
export function referencedMessageParts(
  text: string,
  available: readonly MessagePart[] | undefined,
  explicit?: readonly MessagePart[],
): MessagePart[] | undefined {
  const matched = (available ?? []).filter(
    (part): part is MessageChip => part.type !== "text" && findChipSpan(text, part) !== undefined,
  );
  const chips = dedupeMessageChips(explicit, matched);
  return chips.length ? chips : undefined;
}
