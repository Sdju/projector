import { execFile } from "node:child_process";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  activeExcludePatterns,
  defaultFilesExclude,
  hitsInText,
  isExcludedPath,
} from "@ai-projector/core/modules/workspace/index.ts";
import { isForbiddenPath } from "./projector-guard.ts";

/** Search of the agent `search` tool for a machine without ripgrep. */

const exec = promisify(execFile);
const FALLBACK_FILES = 20_000;
const FALLBACK_FILE_BYTES = 1024 * 1024;
const MAX_LINES = 200;
const BATCH = 16;
const TIME_MS = 10_000;

function clip(text: string, max = 80_000): { text: string; truncated: boolean } {
  return text.length > max
    ? { text: `${text.slice(0, max)}\n…`, truncated: true }
    : { text, truncated: false };
}

/** The shell could not start `rg`: 127 on POSIX shells, "not recognized" on Windows. */
export function ripgrepMissing(result: { exitCode: number | null; stderr: string }) {
  return (
    result.exitCode === 127 ||
    (result.exitCode !== 0 &&
      result.exitCode !== 1 &&
      /\brg\b.*(not found|not recognized|No such file)/i.test(result.stderr))
  );
}

/** What `rg` would not search: dotfiles, secrets and keys. */
function hiddenFromSearch(path: string, root: string) {
  return (
    path.split("/").some((part) => part.startsWith(".")) ||
    /\.(?:pem|key)$/i.test(path) ||
    isForbiddenPath(path, root)
  );
}

const normalize = (path: string) => path.replaceAll("\\", "/").replace(/^\.\//, "");

async function listedByGit(root: string, signal?: AbortSignal) {
  const options = {
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    timeout: TIME_MS,
    signal,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  };
  try {
    const [all, deleted] = await Promise.all([
      exec(
        "git",
        [
          "--literal-pathspecs",
          "-C",
          root,
          "ls-files",
          "-z",
          "--cached",
          "--others",
          "--exclude-standard",
        ],
        options,
      ),
      exec(
        "git",
        ["--literal-pathspecs", "-C", root, "ls-files", "-z", "--deleted"],
        options,
      ).catch(() => ({ stdout: "" })),
    ]);
    const removed = new Set(deleted.stdout.split("\0").filter(Boolean));
    const files = all.stdout.split("\0").filter(Boolean);
    return removed.size ? files.filter((path) => !removed.has(path)) : files;
  } catch {
    return undefined;
  }
}

async function listAgentFiles(
  root: string,
  target: string,
  patterns: readonly string[],
  signal?: AbortSignal,
) {
  if (signal?.aborted) return [];
  const start = normalize(target === "." ? "" : target).replace(/\/+$/, "");
  if (start.startsWith("/") || start.split("/").includes("..")) return [];
  const info = start ? await lstat(join(root, start)).catch(() => undefined) : null;
  if (info === undefined) return [];
  if (info?.isFile()) {
    return hiddenFromSearch(start, root) || isExcludedPath(start, patterns) ? [] : [start];
  }
  if (info && !info.isDirectory()) return [];
  const inside = (path: string) => !start || path === start || path.startsWith(`${start}/`);
  const keep = (path: string) => !hiddenFromSearch(path, root) && !isExcludedPath(path, patterns);
  const gitFiles = await listedByGit(root, signal);
  if (gitFiles) {
    return gitFiles
      .map(normalize)
      .filter((path) => inside(path) && keep(path))
      .sort()
      .slice(0, FALLBACK_FILES);
  }
  const files: string[] = [];
  const stack = [start];
  while (stack.length && files.length < FALLBACK_FILES && !signal?.aborted) {
    const current = stack.pop()!;
    const entries = await readdir(join(root, current), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = current ? `${current}/${entry.name}` : entry.name;
      if (!keep(path)) continue;
      if (entry.isDirectory()) stack.push(path);
      else if (entry.isFile()) files.push(path);
    }
  }
  return files.sort().slice(0, FALLBACK_FILES);
}

/** Same output as `rg --line-number`, produced by Node when ripgrep is not installed. */
export async function searchWithoutRipgrep(
  root: string,
  query: string,
  target: string,
  signal?: AbortSignal,
) {
  const patterns = activeExcludePatterns(defaultFilesExclude());
  // ripgrep's smart case: a capital letter makes the query case-sensitive.
  const caseSensitive = /\p{Lu}/u.test(query);
  // The query is a regular expression for rg; one that does not compile is searched literally.
  let regex = true;
  try {
    new RegExp(query, query.includes("\n") ? "s" : "");
  } catch {
    regex = false;
  }
  const files = await listAgentFiles(root, target, patterns, signal);
  const deadline = Date.now() + TIME_MS;
  const lines: string[] = [];
  for (let index = 0; index < files.length && lines.length < MAX_LINES; index += BATCH) {
    if (signal?.aborted || Date.now() > deadline) break;
    const batch = await Promise.all(
      files.slice(index, index + BATCH).map(async (path) => {
        try {
          const info = await lstat(join(root, path));
          if (!info.isFile() || info.size > FALLBACK_FILE_BYTES) return [];
          const buffer = await readFile(join(root, path));
          if (buffer.subarray(0, 8192).includes(0)) return [];
          return hitsInText(
            path,
            buffer.toString("utf8"),
            query,
            { regex, caseSensitive },
            MAX_LINES,
          ).map((hit) => `${hit.path}:${hit.line}:${hit.text}`);
        } catch {
          return [];
        }
      }),
    );
    for (const found of batch) {
      for (const line of found) {
        lines.push(line);
        if (lines.length >= MAX_LINES) break;
      }
      if (lines.length >= MAX_LINES) break;
    }
  }
  return {
    query,
    path: target,
    exitCode: lines.length ? 0 : 1,
    ...clip(lines.join("\n")),
  };
}
