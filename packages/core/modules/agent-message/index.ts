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
  if (chip.type === "command") return `/${chip.name}`;
  return `[${chip.name}]`;
}

export function messageText(parts: readonly MessagePart[]): string {
  return parts.map((part) => (part.type === "text" ? part.text : chipText(part))).join("");
}

/** Keep mentions in user text only. A chip can itself contain an @name. */
export function mentionText(parts: readonly MessagePart[]): string {
  return parts.map((part) => (part.type === "text" ? part.text : " ")).join("");
}
