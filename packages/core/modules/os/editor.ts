import { basename } from "node:path";

export interface EditorLaunchOptions {
  /** 1-based line number to jump to, when supported by the editor. */
  line?: number;
  /** Explicit editor command from user settings (takes precedence over `$VISUAL`/`$EDITOR`). */
  editor?: string;
  /** Environment variables; defaults to `process.env`. */
  env?: Record<string, string | undefined>;
  /** Resolves whether an executable exists on PATH; defaults to a caller-provided probe. */
  resolveBin?: (bin: string) => string | undefined;
}

export interface EditorLaunchPlan {
  command: string;
  args: string[];
}

const GOTO_COLON_FLAG = new Set(["code", "code-insiders", "cursor", "codium", "windsurf", "zed"]);
const COLON_ONLY = new Set(["subl", "sublime_text", "atom"]);
const PLUS_LINE = new Set(["vim", "nvim", "vi", "nano", "emacs", "hx", "helix", "micro"]);
const JETBRAINS = new Set([
  "idea",
  "webstorm",
  "pycharm",
  "goland",
  "rubymine",
  "phpstorm",
  "clion",
  "rider",
]);

function splitCommand(raw: string | undefined): { bin: string; prefix: string[] } | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  // Split simple whitespace tokens without invoking a shell; quotes around a path are stripped.
  const parts = trimmed
    .match(/"[^"]+"|'[^']+'|\S+/g)
    ?.map((part) => part.replace(/^["']|["']$/g, ""));
  if (!parts?.length || !parts[0]) return null;
  return { bin: parts[0], prefix: parts.slice(1) };
}

function editorName(command: string): string {
  return basename(command)
    .toLowerCase()
    .replace(/\.(exe|cmd|bat|sh)$/i, "");
}

function fileArgsFor(command: string, filePath: string, line?: number): string[] {
  const validLine =
    typeof line === "number" && Number.isInteger(line) && line >= 1 ? line : undefined;
  if (!validLine) return [filePath];
  const name = editorName(command);
  if (GOTO_COLON_FLAG.has(name)) return ["-g", `${filePath}:${validLine}`];
  if (COLON_ONLY.has(name)) return [`${filePath}:${validLine}`];
  if (PLUS_LINE.has(name)) return [`+${validLine}`, filePath];
  if (JETBRAINS.has(name)) return ["--line", String(validLine), filePath];
  return [filePath];
}

/**
 * Picks an external editor (`editor` -> `$VISUAL` -> `$EDITOR` -> `code` -> `cursor`) and builds
 * an argv array without shell concatenation so spaces and Unicode in `filePath` stay intact.
 */
export function resolveEditorLaunch(
  filePath: string,
  options: EditorLaunchOptions = {},
): EditorLaunchPlan | null {
  const env = options.env ?? process.env;
  const resolveBin = options.resolveBin ?? ((bin: string) => bin);
  const candidates = [options.editor, env.VISUAL, env.EDITOR, "code", "cursor"];
  for (const candidate of candidates) {
    const parsed = splitCommand(candidate);
    if (!parsed) continue;
    const resolved = resolveBin(parsed.bin);
    if (!resolved) continue;
    return {
      command: resolved,
      args: [...parsed.prefix, ...fileArgsFor(resolved, filePath, options.line)],
    };
  }
  return null;
}
