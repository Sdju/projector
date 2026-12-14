import { realpath, stat } from "node:fs/promises";
import { os } from "@ai-projector/core/modules/os/index.ts";
import {
  isExcludedPath,
  rankPaths,
  type ProjectPath,
} from "@ai-projector/core/modules/workspace/index.ts";
import { HttpError } from "../http/index.ts";
import { MAX_BYTES, excludePatterns, location } from "./paths.ts";
import { git } from "./git.ts";
import { resolveRevision } from "./git-tree.ts";
import { isMissingBinary, listLocalFiles } from "./search-local.ts";

export type { ProjectPath };

const CACHE_MS = 5000;
const MAX_PATHS = 50000;
const cache = new Map<string, { at: number; paths: ProjectPath[] }>();

function cacheKey(base: string, rev: string | undefined, patterns: string[]) {
  return JSON.stringify([base, rev, patterns]);
}

function normalizeListedPath(path: string) {
  return path.replaceAll("\\", "/").replace(/^\.\//, "");
}

function pathsFromFiles(files: ProjectPath[]): ProjectPath[] {
  const folders = new Set<string>();
  for (const { path } of files) {
    const parts = path.split("/");
    for (let end = 1; end < parts.length; end++) folders.add(parts.slice(0, end).join("/"));
  }
  return [...[...folders].map((path) => ({ path, directory: true })), ...files];
}

/** Every file of the project (what `rg --files` shows, honouring ignores). */
async function listLiveFiles(base: string, patterns: string[]): Promise<ProjectPath[]> {
  const args = ["--files", "--hidden", "--no-require-git", "--null"];
  for (const pattern of patterns) {
    args.push("--glob", `!${pattern}`);
    if (!pattern.endsWith("/**")) args.push("--glob", `!${pattern}/**`);
  }
  let output = "";
  try {
    output = (
      await os.tools.searchFiles(args, { cwd: base, maxBuffer: 16 * MAX_BYTES, timeout: 10000 })
    ).stdout;
  } catch (error) {
    const failure = error as { code?: number | string; stdout?: string };
    // No ripgrep on this machine: list the files with Node instead.
    if (isMissingBinary(error))
      return (await listLocalFiles(base, patterns)).map((path) => ({ path, directory: false }));
    // rg exits 1 for "nothing found" and 2 for partial errors; the partial list is still useful.
    output = failure.stdout ?? "";
  }
  return output
    .split("\0")
    .map(normalizeListedPath)
    .filter(Boolean)
    .slice(0, MAX_PATHS)
    .map((path) => ({ path, directory: false }));
}

/** Files of a committed tree, paths relative to the project folder. */
async function listGitFiles(root: string, rev: string, patterns: string[]): Promise<ProjectPath[]> {
  const commit = await resolveRevision(root, rev);
  let output: string;
  try {
    // From a nested project folder git already names paths relative to that folder.
    output = await git(root, ["ls-tree", "-r", "-z", commit], 16 * MAX_BYTES);
  } catch {
    throw new HttpError(400, "Поиск по снимку недоступен. Уточните запрос.");
  }
  const files: ProjectPath[] = [];
  for (const row of output.split("\0")) {
    const separator = row.indexOf("\t");
    if (separator < 0) continue;
    const [mode, type] = row.slice(0, separator).split(" ");
    if (type !== "blob") continue;
    const path = normalizeListedPath(row.slice(separator + 1));
    if (
      !path ||
      path.startsWith("/") ||
      path.split("/").includes("..") ||
      isExcludedPath(path, patterns)
    )
      continue;
    files.push({ path, directory: false, ...(mode === "100755" && { executable: true }) });
    if (files.length >= MAX_PATHS) break;
  }
  return files;
}

async function listPaths(root: string, rev?: string): Promise<ProjectPath[]> {
  const base = await realpath(root);
  const patterns = await excludePatterns();
  const key = cacheKey(base, rev, patterns);
  const now = Date.now();
  const cached = cache.get(key);
  if (cached && now - cached.at < CACHE_MS) return cached.paths;
  for (const [entryKey, entry] of cache) {
    if (now - entry.at >= CACHE_MS) cache.delete(entryKey);
  }
  const files = rev ? await listGitFiles(base, rev, patterns) : await listLiveFiles(base, patterns);
  const paths = pathsFromFiles(files);
  cache.set(key, { at: Date.now(), paths });
  return paths;
}

/** Files and folders of a project whose path matches `query`, best first. */
export async function findProjectPaths(
  root: string,
  query: string,
  limit = 30,
  rev?: string,
  options?: Parameters<typeof rankPaths>[3],
) {
  if (query.trim().length > 200) throw new HttpError(400, "Запрос длиннее 200 символов");
  const cap = Math.min(200, Math.max(1, Math.floor(limit) || 30));
  const paths = await listPaths(root, rev);
  if (rev || !options?.filesOnly) return rankPaths(paths, query, cap, options);
  const matches = rankPaths(paths, query, cap, options);
  const available = async (items: ProjectPath[]) => {
    const checked = await Promise.all(
      items.map(async (item) => {
        const stats = await location(root, item.path)
          .then((full) => stat(full))
          .catch(() => undefined);
        if (!stats?.isFile()) return [];
        const name = item.path.slice(item.path.lastIndexOf("/") + 1);
        return [
          { ...item, ...(os.tools.isExecutableFile(name, stats.mode) && { executable: true }) },
        ];
      }),
    );
    return checked.flat();
  };
  const files = await available(matches);
  if (files.length || !options.recent?.length) return files;
  return available(rankPaths(paths, query, cap, { filesOnly: true }));
}
