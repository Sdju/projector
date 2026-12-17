import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  hitsInText,
  isExcludedPath,
  type SearchHit,
  type SearchOptions,
} from "@ai-projector/core/modules/workspace/index.ts";
import { HttpError } from "../http/index.ts";
import { MAX_BYTES } from "./paths.ts";
import { git } from "./git.ts";

/**
 * Search without ripgrep: the same hits, found by Node itself. It is the fallback for a machine
 * where `rg` is not installed, so it is slower than ripgrep but never leaves search dead.
 */

export const MAX_LOCAL_FILES = 50000;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_HITS = 200;
const BATCH = 16;
const TIME_MS = 10_000;

/** The error `execFile` raises when the binary is not on PATH. */
export function isMissingBinary(error: unknown) {
  return (error as { code?: number | string } | undefined)?.code === "ENOENT";
}

const normalize = (path: string) => path.replaceAll("\\", "/").replace(/^\.\//, "");

/** Tracked and untracked-but-not-ignored files, as `git` sees them; undefined outside a repo. */
async function listedByGit(base: string) {
  try {
    // Outside a repository the first command fails. A concurrent --deleted process
    // could still hold the directory open on Windows when the fallback returns.
    const output = await git(
      base,
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      16 * MAX_BYTES,
    );
    const deletedOutput = await git(base, ["ls-files", "-z", "--deleted"], 16 * MAX_BYTES).catch(
      () => "",
    );
    const deleted = new Set(deletedOutput.split("\0").filter(Boolean));
    const files = output.split("\0").filter(Boolean);
    return deleted.size ? files.filter((path) => !deleted.has(path)) : files;
  } catch {
    return undefined;
  }
}

/** Plain directory walk for a folder that is not a git project; symlinks are not followed. */
async function walk(
  base: string,
  start: string,
  patterns: readonly string[],
  signal?: AbortSignal,
) {
  const files: string[] = [];
  const stack = [start];
  while (stack.length && files.length < MAX_LOCAL_FILES && !signal?.aborted) {
    const directory = stack.pop()!;
    const entries = await readdir(join(base, directory), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = directory ? `${directory}/${entry.name}` : entry.name;
      if (isExcludedPath(path, patterns)) continue;
      if (entry.isDirectory()) stack.push(path);
      else if (entry.isFile()) files.push(path);
    }
  }
  return files;
}

/**
 * Files of a project, like `rg --files --hidden`: ignore files are honoured through git when the
 * folder is a repository, and the exclude patterns always apply. `scope` is a file or folder
 * (project-relative) to stay inside.
 */
export async function listLocalFiles(
  base: string,
  patterns: readonly string[],
  scope = "",
  signal?: AbortSignal,
): Promise<string[]> {
  if (signal?.aborted) return [];
  const root = normalize(scope).replace(/\/+$/, "");
  if (root.startsWith("/") || root.split("/").includes("..")) return [];
  const info = root && root !== "." ? await lstat(join(base, root)).catch(() => undefined) : null;
  if (info === undefined) return [];
  if (info?.isFile()) return isExcludedPath(root, patterns) ? [] : [root];
  if (info && !info.isDirectory()) return [];
  const start = info ? root : "";
  const inside = (path: string) => !start || path === start || path.startsWith(`${start}/`);
  const listed = await listedByGit(base);
  const files = listed
    ? listed.map(normalize).filter((path) => inside(path) && !isExcludedPath(path, patterns))
    : await walk(base, start, patterns, signal);
  return files.sort().slice(0, MAX_LOCAL_FILES);
}

async function readText(full: string) {
  const info = await lstat(full);
  if (!info.isFile() || info.size > MAX_FILE_BYTES) return undefined;
  const file = await open(full, "r");
  try {
    const buffer = await file.readFile();
    // ripgrep skips binary files; a NUL in the head is the same signal.
    return buffer.subarray(0, 8192).includes(0) ? undefined : buffer.toString("utf8");
  } finally {
    await file.close();
  }
}

export interface LocalSearchOptions {
  patterns: readonly string[];
  /** File or folder (project-relative) to search in. */
  scope?: string;
  /** Files that must never be read (secrets). */
  skip?: (path: string) => boolean;
  /** Maximum matches kept per file (default 5). */
  maxPerFile?: number;
  /** Abort signal to stop scanning early. */
  signal?: AbortSignal;
}

/** Hits of a text query across the project, in path order; `incomplete` when time ran out. */
export async function searchLocal(
  base: string,
  query: string,
  options: SearchOptions,
  settings: LocalSearchOptions,
): Promise<{ hits: SearchHit[]; incomplete: boolean }> {
  if (options.regex) {
    try {
      new RegExp(query, query.includes("\n") ? "s" : "");
    } catch {
      throw new HttpError(400, "Некорректное регулярное выражение");
    }
  }
  if (settings.signal?.aborted) return { hits: [], incomplete: true };
  const files = (
    await listLocalFiles(base, settings.patterns, settings.scope, settings.signal)
  ).filter((path) => !settings.skip?.(path));
  const deadline = Date.now() + TIME_MS;
  const hits: SearchHit[] = [];
  let index = 0;
  for (; index < files.length && hits.length <= MAX_HITS; index += BATCH) {
    if (settings.signal?.aborted || Date.now() > deadline) break;
    const batch = await Promise.all(
      files.slice(index, index + BATCH).map(async (path) => {
        try {
          const content = await readText(join(base, path));
          return content === undefined
            ? []
            : hitsInText(path, content, query, options, settings.maxPerFile);
        } catch {
          return [];
        }
      }),
    );
    for (const found of batch) hits.push(...found);
  }
  return { hits, incomplete: index < files.length && hits.length <= MAX_HITS };
}
