import { expect, test } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = await realpath(await mkdtemp(join(tmpdir(), "projector-worktrees-")));
process.env.XDG_DATA_HOME = join(root, "data");
await mkdir(process.env.XDG_DATA_HOME, { recursive: true });
const { createWorktree, forkWorktree, mergeWorktree, removeWorktree, worktreeCwd, worktreeStatus } =
  await import("../modules/agent/worktrees.ts");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

async function project(name) {
  const dir = join(root, name);
  await mkdir(join(dir, "app"), { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@t");
  git(dir, "config", "user.name", "t");
  // The test compares file contents byte for byte; Windows must not rewrite LF to CRLF.
  git(dir, "config", "core.autocrlf", "false");
  await writeFile(join(dir, "app", "a.txt"), "one\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "init");
  return dir;
}

test("an agent works in its own copy, which is merged into the project on request", async () => {
  const main = await project("merge");
  const folder = join(main, "app");
  const copy = await createWorktree("p1", folder);
  expect(copy.cwd.replaceAll("\\", "/").endsWith("/app")).toBe(true);
  expect(await worktreeCwd("p1", copy.id, folder)).toBe(copy.cwd);

  await writeFile(join(copy.cwd, "a.txt"), "two\n");
  await writeFile(join(copy.cwd, "new.txt"), "n\n");
  expect(await readFile(join(folder, "a.txt"), "utf8")).toBe("one\n");
  expect((await worktreeStatus("p1", copy.id, folder)).changed).toBe(2);

  const result = await mergeWorktree("p1", copy.id, folder);
  expect(result.merged).toBe(true);
  expect(await readFile(join(folder, "a.txt"), "utf8")).toBe("two\n");
  expect(await readFile(join(folder, "new.txt"), "utf8")).toBe("n\n");
  expect(existsSync(copy.cwd)).toBe(false);
  expect(git(main, "branch", "--list", copy.branch)).toBe("");
});

test("a copy can be thrown away and its identifier is checked", async () => {
  const main = await project("discard");
  const folder = join(main, "app");
  const copy = await createWorktree("p2", folder);
  await writeFile(join(copy.cwd, "a.txt"), "lost\n");
  await removeWorktree("p2", copy.id, folder);
  expect(existsSync(copy.cwd)).toBe(false);
  expect(await readFile(join(folder, "a.txt"), "utf8")).toBe("one\n");
  await expect(worktreeCwd("p2", copy.id, folder)).rejects.toThrow("удалена");
  await expect(worktreeCwd("p2", "../../etc", folder)).rejects.toThrow("Некорректная");
});

test("a conflicting merge is undone and the project stays as it was", async () => {
  const main = await project("conflict");
  const folder = join(main, "app");
  const copy = await createWorktree("p3", folder);
  await writeFile(join(copy.cwd, "a.txt"), "from agent\n");
  await writeFile(join(folder, "a.txt"), "from user\n");
  git(main, "commit", "-qam", "user change");
  await expect(mergeWorktree("p3", copy.id, folder)).rejects.toThrow("проект не изменён");
  expect(await readFile(join(folder, "a.txt"), "utf8")).toBe("from user\n");
  expect(git(main, "status", "--porcelain")).toBe("");
});

test("a folder outside git cannot be isolated", async () => {
  const plain = join(root, "plain");
  await mkdir(plain);
  await expect(createWorktree("p4", plain)).rejects.toThrow("git-проекте");
  await rm(plain, { recursive: true, force: true });
});

test("status counts paths once against the original copy even after commits and main advances", async () => {
  const main = await project("count");
  const copy = await createWorktree("count", main);
  const count = async () => (await worktreeStatus("count", copy.id, main)).changed;
  await writeFile(join(copy.cwd, "app/a.txt"), "two");
  git(copy.cwd, "commit", "-qam", "change");
  expect(await count()).toBe(1);
  git(main, "merge", "--ff-only", copy.branch);
  await writeFile(join(copy.cwd, "app/a.txt"), "three");
  git(copy.cwd, "add", "-A");
  await mkdir(join(copy.cwd, "new"));
  for (const file of ["one", "two"]) await writeFile(join(copy.cwd, "new", file), "new");
  expect(await count()).toBe(3);
  const fork = await forkWorktree("count", main, copy.cwd);
  expect((await worktreeStatus("count", fork.id, main)).changed).toBe(0);
  expect(await count()).toBe(3);
});

test.each(["untracked", "staged", "committed", "removed"])(
  "merge and fork preserve copies with a hidden path (%s)",
  async (state) => {
    const main = await project(state);
    const copy = await createWorktree(state, main);
    const base = git(main, "rev-parse", "HEAD");
    await writeFile(join(copy.cwd, "app/.env"), "TEST=fixture");
    if (state !== "untracked") git(copy.cwd, "add", "-f", "app/.env");
    if (state === "committed" || state === "removed") git(copy.cwd, "commit", "-qm", "hidden");
    if (state === "removed") {
      git(copy.cwd, "rm", "-q", "app/.env");
      git(copy.cwd, "commit", "-qm", "removed");
    }
    const before = git(copy.cwd, "status", "--porcelain");
    const head = git(copy.cwd, "rev-parse", "HEAD");
    await expect(mergeWorktree(state, copy.id, main)).rejects.toThrow("скрытых от ревью");
    await expect(forkWorktree(state, main, copy.cwd)).rejects.toThrow("скрытых от ревью");
    expect(git(main, "rev-parse", "HEAD")).toBe(base);
    expect(git(copy.cwd, "rev-parse", "HEAD")).toBe(head);
    expect(git(copy.cwd, "status", "--porcelain")).toBe(before);
  },
);

test("a commit hook cannot add a hidden file to the merged revision", async () => {
  const main = await project("hook");
  const copy = await createWorktree("hook", main);
  const hooks = join(main, ".git", "hooks");
  await mkdir(hooks, { recursive: true });
  git(main, "config", "core.hooksPath", hooks);
  await writeFile(join(hooks, "pre-commit"), "#!/bin/sh\necho fixture > .env\ngit add -f .env\n", {
    mode: 0o755,
  });
  await writeFile(join(copy.cwd, "app/a.txt"), "two");
  await expect(mergeWorktree("hook", copy.id, main)).rejects.toThrow("скрытых от ревью");
  expect(existsSync(copy.cwd)).toBe(true);
  expect(existsSync(join(main, ".env"))).toBe(false);
  expect(await readFile(join(main, "app/a.txt"), "utf8")).toBe("one\n");
});
