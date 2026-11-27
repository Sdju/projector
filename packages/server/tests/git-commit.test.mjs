import { expect, test } from "vite-plus/test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { commitProjectGit, mutateProjectGit } from "../modules/workspace/index.ts";

async function repository() {
  const base = await mkdtemp(join(tmpdir(), "projector-commit-"));
  const run = (...args) => execFileSync("git", ["-C", base, ...args], { encoding: "utf8" });
  run("init", "-q", "-b", "main");
  run("config", "user.name", "Commit Test");
  run("config", "user.email", "commit@example.test");
  return { base, run };
}

test("commits staged changes, supports stageAll and amend, and rejects invalid states", async () => {
  const plain = await mkdtemp(join(tmpdir(), "projector-nogit-"));
  const { base, run } = await repository();
  try {
    await expect(commitProjectGit(plain, { message: "init" })).rejects.toMatchObject({
      status: 409,
    });
    await expect(commitProjectGit(base, { message: "   " })).rejects.toMatchObject({
      status: 400,
    });
    await expect(commitProjectGit(base, { message: "amend", amend: true })).rejects.toMatchObject({
      status: 409,
    });

    await writeFile(join(base, "a.txt"), "hello\n");
    await expect(commitProjectGit(base, { message: "empty index" })).rejects.toMatchObject({
      status: 409,
    });

    await mutateProjectGit(base, "stage", "a.txt");
    const first = await commitProjectGit(base, { message: "feat: initial\n\n- add a.txt" });
    expect(first.hash).toMatch(/^[0-9a-f]{7,}$/);
    expect(first.subject).toBe("feat: initial");
    expect(first.overview.changes).toStrictEqual([]);
    expect(run("log", "-1", "--format=%B").trim()).toBe("feat: initial\n\n- add a.txt");

    await writeFile(join(base, "a.txt"), "updated\n");
    await writeFile(join(base, "b.txt"), "new file\n");
    const second = await commitProjectGit(base, {
      message: "chore: update and add b",
      stageAll: true,
    });
    expect(second.subject).toBe("chore: update and add b");
    expect(second.overview.changes).toStrictEqual([]);
    expect(run("rev-list", "--count", "HEAD").trim()).toBe("2");

    await writeFile(join(base, "b.txt"), "amended\n");
    const amended = await commitProjectGit(base, {
      message: "chore: update and add b (amended)",
      stageAll: true,
      amend: true,
    });
    expect(amended.subject).toBe("chore: update and add b (amended)");
    expect(amended.overview.changes).toStrictEqual([]);
    expect(run("rev-list", "--count", "HEAD").trim()).toBe("2");
  } finally {
    await rm(plain, { recursive: true, force: true });
    await rm(base, { recursive: true, force: true });
  }
});
