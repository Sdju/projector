import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

interface HashCacheEntry {
  signature: string;
  hash: string;
}

const maxHashCacheEntries = 256;
const host = globalThis as typeof globalThis & {
  projectorPluginHashCache?: Map<string, HashCacheEntry>;
};
const hashCache = (host.projectorPluginHashCache ??= new Map());

interface PackageFile {
  path: string;
  relative: string;
  size: number;
  mtimeMs: number;
}

/**
 * A content hash of the package: paths, sizes and bytes, sorted by path. It is the value the user
 * confirms before an agent plugin may run, so a changed package needs a new confirmation.
 * Results are cached by `(root, sorted [relative, size, mtimeMs])` so repeated scans do not
 * re-read unchanged `node_modules` trees.
 */
export async function hashPackage(root: string): Promise<string> {
  const files: PackageFile[] = [];
  async function walk(directory: string, prefix: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const path = join(directory, entry.name);
      const relative = `${prefix}${entry.name}`;
      if (entry.isSymbolicLink())
        throw new Error("Символические ссылки в плагине не поддерживаются");
      if (entry.isDirectory()) {
        await walk(path, `${relative}/`);
        continue;
      }
      if (!entry.isFile()) continue;
      const info = await lstat(path);
      files.push({ path, relative, size: info.size, mtimeMs: info.mtimeMs });
    }
  }
  await walk(root, "");
  const signature = files
    .map((file) => `${file.relative}\0${file.size}\0${file.mtimeMs}`)
    .join("\n");
  const cached = hashCache.get(root);
  if (cached && cached.signature === signature) {
    // Refresh insertion order for simple LRU eviction.
    hashCache.delete(root);
    hashCache.set(root, cached);
    return cached.hash;
  }
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(`${file.relative}\0${file.size}\0`);
    for await (const chunk of createReadStream(file.path)) hash.update(chunk);
  }
  const digest = hash.digest("hex");
  if (hashCache.size >= maxHashCacheEntries) {
    const oldest = hashCache.keys().next().value;
    if (oldest !== undefined) hashCache.delete(oldest);
  }
  hashCache.set(root, { signature, hash: digest });
  return digest;
}

/** Whether the stored confirmation still describes the package on disk. */
export function isTrusted(stored: string | undefined, current: string | undefined): boolean {
  return !!stored && !!current && stored === current;
}
