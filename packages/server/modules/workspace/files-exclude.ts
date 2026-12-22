import { AsyncLocalStorage } from "node:async_hooks";
import {
  activeExcludePatterns,
  isExcludedPath,
  normalizeFilesExclude,
  type FilesExcludeMap,
} from "@ai-projector/core/modules/workspace/index.ts";
import { settingsSection, settingsFile } from "../settings-store/index.ts";
const override = new AsyncLocalStorage<FilesExcludeMap>();
let cache: { path: string; value: FilesExcludeMap; patterns?: string[] } | undefined;

const section = settingsSection("filesExclude", normalizeFilesExclude);

/** Run workspace code against an in-memory exclude map (parallel-safe in tests). */
export function withFilesExclude<T>(
  exclude: FilesExcludeMap,
  run: () => Promise<T> | T,
): Promise<T> {
  return override.run(normalizeFilesExclude(exclude), () => Promise.resolve(run()));
}

export async function readFilesExclude(): Promise<FilesExcludeMap> {
  const local = override.getStore();
  if (local) return { ...local };
  const path = settingsFile();
  if (cache?.path === path) return { ...cache.value };
  const value = await section.read();
  cache = { path, value };
  return { ...value };
}

export async function writeFilesExclude(input: unknown): Promise<FilesExcludeMap> {
  const exclude = normalizeFilesExclude(input);
  const local = override.getStore();
  if (local) {
    Object.keys(local).forEach((key) => delete local[key]);
    Object.assign(local, exclude);
    return { ...local };
  }
  const path = settingsFile();
  await section.set(exclude);
  cache = { path, value: exclude };
  return { ...exclude };
}

export async function excludePatterns(): Promise<string[]> {
  const local = override.getStore();
  if (local) return activeExcludePatterns(local);
  const path = settingsFile();
  const value = await readFilesExclude();
  if (cache?.path === path && cache.patterns) return cache.patterns;
  const patterns = activeExcludePatterns(value);
  if (cache?.path === path) cache.patterns = patterns;
  return patterns;
}

export async function pathIsExcluded(path: string): Promise<boolean> {
  return isExcludedPath(path, await excludePatterns());
}
