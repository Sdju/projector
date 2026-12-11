import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { isExcludedPath, type RepositoryList } from "@ai-projector/core/modules/workspace/index.ts";
import { excludePatterns } from "./files-exclude.ts";
import { projectGit } from "./git.ts";

const skip = new Set([
  "node_modules",
  "vendor",
  "target",
  "build",
  "dist",
  "coverage",
  "__pycache__",
]);
const maxDirectories = 2500;
const maxRepositories = 100;

/** Breadth first so a deep source tree cannot starve neighbouring repositories. */
export async function projectRepositories(root: string): Promise<RepositoryList> {
  const patterns = await excludePatterns();
  const queue = [""];
  const paths: string[] = [];
  let truncated = false;
  let unreadable = 0;
  for (const path of queue) {
    const entries = await readdir(join(root, path), { withFileTypes: true }).catch(() => null);
    if (!entries) {
      unreadable++;
      continue;
    }
    if (entries.some((entry) => entry.name === ".git" && (entry.isDirectory() || entry.isFile()))) {
      if (paths.length === maxRepositories) {
        truncated = true;
        break;
      }
      paths.push(path);
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || skip.has(entry.name)) continue;
      const child = path ? path + "/" + entry.name : entry.name;
      if (isExcludedPath(child, patterns)) continue;
      if (queue.length >= maxDirectories) {
        truncated = true;
        break;
      }
      queue.push(child);
    }
  }
  const repositories: RepositoryList["repositories"] = [];
  for (let i = 0; i < paths.length; i += 4) {
    const batch = await Promise.all(
      paths.slice(i, i + 4).map(async (path) => {
        const folder = join(root, path);
        const git = await projectGit(folder, { summary: true }).catch(() => null);
        return { path, folder, git: git?.available ? git : null };
      }),
    );
    repositories.push(...batch);
  }
  return { repositories, truncated, unreadable };
}
