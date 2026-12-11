import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "vite-plus/test";
import { projectRepositories } from "../modules/workspace/index.ts";
import { withFilesExclude } from "../modules/workspace/files-exclude.ts";

const git = (cwd, ...args) => execFileSync("git", args, { cwd });
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "projector-repos-"));
  t.onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
test("discovers independent Git roots under a plain folder without registering package folders or following links", async (t) => {
  const dir = await fixture(t);
  for (const path of [
    "services/api",
    "web",
    "node_modules/ignored",
    "private",
    "web/packages/buttons",
  ]) {
    const folder = join(dir, path);
    await mkdir(folder, { recursive: true });
    if (path === "web/packages/buttons") await writeFile(join(folder, "package.json"), "{}");
    else git(folder, "init", "-q", "-b", "main");
  }
  await symlink(join(dir, "web"), join(dir, "alias"), "junction");
  await writeFile(join(dir, "web", "new file.txt"), "new");
  await mkdir(join(dir, "broken", ".git"), { recursive: true });
  const result = await withFilesExclude({ "**/private": true }, () => projectRepositories(dir));
  expect(result.repositories.map((r) => r.path).sort()).toEqual(["broken", "services/api", "web"]);
  expect(result.repositories.find((r) => r.path === "web").git).toMatchObject({
    branch: "main",
    changes: [{ path: "new file.txt" }, { path: "packages/buttons/package.json" }],
  });
  expect(result.repositories.find((r) => r.path === "services/api").git.changes).toEqual([]);
  expect(result.repositories.find((r) => r.path === "broken").git).toBeNull();
  expect(result.truncated).toBe(false);
});
test("reports root, nested repo and linked worktree separately", async (t) => {
  const dir = await fixture(t);
  git(dir, "init", "-q", "-b", "main");
  git(
    dir,
    "-c",
    "user.name=fixture",
    "-c",
    "user.email=t@example.org",
    "commit",
    "--allow-empty",
    "-qm",
    "base",
  );
  git(dir, "worktree", "add", "-q", "-b", "other", "linked");
  git(dir, "init", "-q", "-b", "independent", "nested");
  const result = await projectRepositories(dir);
  expect(Object.fromEntries(result.repositories.map((r) => [r.path, r.git?.branch]))).toEqual({
    "": "main",
    linked: "other",
    nested: "independent",
  });
});
