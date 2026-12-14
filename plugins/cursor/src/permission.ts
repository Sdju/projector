export function cursorPermissionInput(params: Record<string, unknown>): unknown {
  const meta = params._meta;
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return undefined;
  const input = (meta as Record<string, unknown>).subagentInput;
  return input && typeof input === "object" && !Array.isArray(input) ? input : undefined;
}

/** Cursor and Grok Build keep the shell command in a backtick-wrapped title (with optional `Execute `). */
export function cursorShellCommand(toolCall: Record<string, unknown>): string {
  const rawTitle = typeof toolCall.title === "string" ? toolCall.title.trim() : "";
  const title = rawTitle.replace(/^Execute\s+/i, "");
  if (title.length >= 3 && title.startsWith("`") && title.endsWith("`"))
    return title.slice(1, -1).trim();
  const input = toolCall.rawInput;
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const command = (input as { command?: unknown }).command;
    if (typeof command === "string" && command.trim()) return command.trim();
  }
  return "";
}
