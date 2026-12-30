import { expect, test } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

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

const { inventory, manageCopy } = await import("../modules/agent/worktree-inventory.ts");
test("inventory rechecks ignored files, pinning and merged orphan branches", async () => {
  const main = await project("inventory");
  const copy = await createWorktree("inventory", main);
  const row = async () => (await inventory("inventory", main)).find((r) => r.id === copy.id);
  const { head } = await row();
  const act = (action) => manageCopy("inventory", main, copy.id, action, head);
  expect((await row()).clean).toBe(true);
  await act("pin");
  await expect(act("clean")).rejects.toThrow();
  await act("unpin");
  await writeFile(join(main, ".git/info/exclude"), "private\n");
  await writeFile(join(copy.cwd, "private"), "local");
  await expect(act("clean")).rejects.toThrow();
  await rm(join(copy.cwd, "private"));
  await act("release");
  expect(await row()).toMatchObject({ path: "", pinned: true });
  await act("unpin");
  await act("clean");
  expect(await row()).toBeUndefined();
});
test("unknown branches stay read only and changed destinations prevent merging", async () => {
  const main = await project("target");
  const copy = await createWorktree("target", main);
  git(main, "branch", "projector/aaaaaaaa");
  git(main, "checkout", "-qb", "other");
  await expect(mergeWorktree("target", copy.id, main)).rejects.toThrow("Целевая");
  expect((await inventory("target", main)).find((r) => r.id === "aaaaaaaa")).toMatchObject({
    managed: false,
    clean: false,
  });
});

test("shared chat turns protect a copy until removed", async () => {
  const { saveHistory, deleteHistory } = await import("../modules/agent/history-store.ts");
  const { assertCopyAvailable } = await import("../modules/agent/worktree-inventory.ts");
  const main = await project("linked");
  const copy = await createWorktree("linked", main);
  for (const chat of ["first", "second"])
    saveHistory(chat, [{ id: "turn", role: "assistant", worktree: copy }], {
      project: "linked",
      backend: "codex",
      title: chat,
    });
  const row = async () => (await inventory("linked", main)).find((r) => r.id === copy.id);
  expect((await row()).linked).toHaveLength(2);
  await expect(assertCopyAvailable("linked", copy.id, "chat")).rejects.toThrow();
  deleteHistory("first");
  expect((await row()).clean).toBe(false);
  await expect(assertCopyAvailable("linked", copy.id, "job")).rejects.toThrow();
  deleteHistory("second");
  expect((await row()).clean).toBe(true);
});

test("a locked copy survives discard and unmerged commits survive cleanup", async () => {
  const main = await project("locked");
  const copy = await createWorktree("locked", main);
  git(main, "worktree", "lock", copy.cwd);
  await expect(removeWorktree("locked", copy.id, main)).rejects.toThrow();
  git(main, "worktree", "unlock", copy.cwd);
  await writeFile(join(copy.cwd, "app/a.txt"), "unique");
  git(copy.cwd, "commit", "-qam", "unique");
  const row = (await inventory("locked", main)).find((r) => r.id === copy.id);
  expect(row).toMatchObject({ ahead: 1, clean: false, release: true, remove: true });
  await expect(manageCopy("locked", main, copy.id, "clean", row.head)).rejects.toThrow();
  await manageCopy("locked", main, copy.id, "remove", row.head);
  expect((await inventory("locked", main)).find((item) => item.id === copy.id)).toBeUndefined();
  expect(git(main, "branch", "--list", copy.branch)).toBe("");
});

test("merge keeps ignored local files and reports the retained folder", async () => {
  const main = await project("retain");
  const copy = await createWorktree("retain", main);
  await writeFile(join(main, ".git/info/exclude"), "private\n");
  await writeFile(join(copy.cwd, "private"), "local");
  await writeFile(join(copy.cwd, "app/a.txt"), "merged");
  const result = await mergeWorktree("retain", copy.id, main);
  expect(result.merged).toBe(true);
  expect(result.message).toContain("сохранены");
  expect(await readFile(join(main, "app/a.txt"), "utf8")).toBe("merged");
  expect(await readFile(join(copy.cwd, "private"), "utf8")).toBe("local");
});

test("a retained branch restores its committed files in the original subdirectory", async () => {
  const main = await project("restore");
  const path = join(main, "app");
  const copy = await createWorktree("restore", path);
  await writeFile(join(copy.cwd, "a.txt"), "committed");
  git(copy.cwd, "commit", "-qam", "work");
  const head = git(copy.cwd, "rev-parse", "HEAD");
  await manageCopy("restore", path, copy.id, "release", head);
  await expect(manageCopy("restore", path, copy.id, "restore", "stale")).rejects.toThrow();
  git(main, "merge", "--ff-only", copy.branch);
  await manageCopy("restore", path, copy.id, "restore", head);
  expect((await worktreeStatus("restore", copy.id, path)).changed).toBe(1);
  expect(await readFile(join(await worktreeCwd("restore", copy.id, path), "a.txt"), "utf8")).toBe(
    "committed",
  );
  expect((await inventory("restore", path)).find((r) => r.id === copy.id)).toMatchObject({
    attach: true,
    pinned: true,
    ahead: 0,
  });
});
test("legacy adoption requires the original marker, verified branch and explicit target", async () => {
  const main = await project("legacy");
  const copy = await createWorktree("legacy", main);
  const { forgetCopy } = await import("../modules/agent/worktree-registry.ts");
  forgetCopy("legacy", copy.id);
  const head = git(main, "rev-parse", "HEAD");
  const adopt = (target) => manageCopy("legacy", main, copy.id, "adopt", head, target);
  await expect(adopt("wrong")).rejects.toThrow();
  git(copy.cwd, "update-ref", "-d", "refs/worktree/projector-base");
  await expect(adopt("main")).rejects.toThrow();
  git(copy.cwd, "update-ref", "refs/worktree/projector-base", head);
  await adopt("main");
  expect((await inventory("legacy", main)).find((r) => r.id === copy.id)).toMatchObject({
    managed: true,
    pinned: true,
    target: "main",
  });
  git(copy.cwd, "checkout", "-qb", "renamed");
  await expect(worktreeCwd("legacy", copy.id, main)).rejects.toThrow("изменилась");
});

test("an external worktree folder can be removed without deleting its branch", async () => {
  const main = await project("external-remove");
  const folder = join(root, "external-copy");
  git(main, "worktree", "add", "-q", "-b", "external-topic", folder);
  await writeFile(join(folder, "local.txt"), "unsaved");
  // Git for Windows reports forward slashes. Pass the inventory path back as the UI does.
  const findCopy = async () =>
    (await inventory("external-remove", main)).find((item) => relative(folder, item.path) === "");
  const row = await findCopy();
  expect(row).toMatchObject({ external: "Внешнее дерево", remove: true });

  await manageCopy("external-remove", main, "", "remove", "", "", row.path);
  expect(existsSync(folder)).toBe(false);
  expect(git(main, "branch", "--list", "external-topic")).toBe("external-topic");
  expect(await findCopy()).toBeUndefined();

  git(main, "worktree", "add", "-q", folder);
  await rm(folder, { recursive: true, force: true });
  const stale = await findCopy();
  expect(stale).toMatchObject({ prunable: true, remove: true });
  await manageCopy("external-remove", main, "", "remove", "", "", stale.path);
  expect(await findCopy()).toBeUndefined();
});

test("merge asks about incompatible intent and confirms the resolution without dumping the branch", async () => {
  const { mergeWorkflow } = await import("../modules/workflows/builtin-merge.ts");
  await import("../../../tests/helpers/builtins.mjs");
  const main = await project("resolution");
  const copy = await createWorktree("resolution", main);
  await writeFile(join(copy.cwd, "app/a.txt"), "source\n");
  for (let i = 0; i < 40; i++)
    await writeFile(join(copy.cwd, `clean-${i}.txt`), "unrelated-patch-content\n");
  await writeFile(join(main, "app/a.txt"), "target\n");
  git(main, "commit", "-qam", "target");

  const result = await mergeWorktree("resolution", copy.id, main, {
    builtin: true,
    async run(_, cwd, input, apply) {
      const ctx = {
        cwd,
        signal: new AbortController().signal,
        step: (_, fn) => fn(),
        async ask({ id, prompt, confirm }) {
          if (id === "resolution") return "agent";
          if (!id) {
            expect(prompt).toBe("Какой режим оставить?");
            return "Оба";
          }
          expect(id).toBe("merge-apply");
          expect(confirm).toBe(true);
          expect(prompt).toContain("Сохранены оба режима");
          expect(prompt).toContain("Тесты не запускались");
          expect(prompt).toContain("Вне конфликтов исправлено файлов: 1");
          expect(prompt).toContain("clean-1.txt");
          expect(prompt).not.toMatch(/unrelated-patch-content|diff --git|clean-39/);
          expect(prompt.length).toBeLessThan(800);
          expect(await readFile(join(main, "app/a.txt"), "utf8")).toBe("target\n");
          return "apply";
        },
        async agent({ continueJobId, task }) {
          if (!continueJobId)
            return { jobId: "first", result: '{"question":"Какой режим оставить?"}' };
          expect(continueJobId).toBe("first");
          expect(task).toContain("Оба");
          await writeFile(join(cwd, "app/a.txt"), "target\nsource\n");
          await writeFile(join(cwd, "clean-1.txt"), "extra\n");
          git(cwd, "add", "-A");
          return {
            result:
              '{"decision":"Сохранены оба режима","checks":"Тесты не запускались","risk":"diff --git a/b b/b"}',
          };
        },
      };
      const output = await mergeWorkflow.run(ctx, input);
      expect(output.status).toBe("ready");
      return apply(ctx, output.report);
    },
  });
  expect(result.merged).toBe(true);
  expect(await readFile(join(main, "app/a.txt"), "utf8")).toBe("target\nsource\n");
});
