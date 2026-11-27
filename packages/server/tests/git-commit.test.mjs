import { expect, test } from "vite-plus/test";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import {
  commitProjectGit,
  generateProjectCommitMessage,
  mutateProjectGit,
} from "../modules/workspace/index.ts";
import { resetServiceRole, saveServiceRole } from "../modules/agent-roles/index.ts";
import { closeSpendStore } from "../modules/spend/store.ts";
import { providersPath } from "../../core/modules/app-paths/index.ts";
import { DEFAULT_COMMIT_MESSAGE_PROMPT } from "../../core/modules/agent-role/index.ts";
import { scriptedModel } from "../../../tests/helpers/scripted-model.mjs";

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

test("generates the draft with the commit role model and prompt, then restores defaults", async () => {
  const { base, run } = await repository();
  const data = await mkdtemp(join(tmpdir(), "projector-commit-settings-"));
  const model = await scriptedModel([{ text: "docs: update notes" }]);
  const previous = process.env.XDG_DATA_HOME;
  const originalFetch = globalThis.fetch;
  const requests = [];
  process.env.XDG_DATA_HOME = data;
  globalThis.fetch = async (url, init) => {
    const target = url instanceof Request ? url.url : url instanceof URL ? url.href : url;
    if (target.startsWith(model.url) && typeof init?.body === "string")
      requests.push(JSON.parse(init.body));
    return originalFetch(url, init);
  };
  try {
    await mkdir(join(data, "projector"));
    await writeFile(
      providersPath(),
      JSON.stringify({
        activeProviderId: "test",
        providers: [
          {
            id: "test",
            name: "Test",
            kind: "custom",
            thinkingStyle: "none",
            url: model.url,
            enabled: true,
            models: [
              { id: "default-model", alias: "default-model" },
              { id: "commit-model", alias: "commit-alias" },
            ],
          },
        ],
      }),
    );
    await writeFile(join(base, "notes.txt"), "before\n");
    run("add", ".");
    run("commit", "-qm", "Initial notes");
    await writeFile(join(base, "notes.txt"), "after\n");
    run("add", ".");

    const prompt = "Use English.\nUse Conventional Commits.";
    await saveServiceRole("commit-message", { provider: "test:commit-alias" }, prompt);
    expect(await generateProjectCommitMessage(base)).toEqual({
      message: "docs: update notes",
      staged: true,
    });
    expect(requests[0].model).toBe("commit-model");
    expect(requests[0].messages).toEqual([
      { role: "system", content: prompt },
      { role: "user", content: expect.stringContaining("Initial notes") },
    ]);
    expect(requests[0].messages[1].content).toContain("+after");

    await saveServiceRole("commit-message", {});
    await generateProjectCommitMessage(base);
    expect(requests[1].model).toBe("default-model");
    expect(requests[1].messages[0].content).toBe(prompt);

    await saveServiceRole("commit-message", { provider: "test:commit-alias" }, "  ");
    await generateProjectCommitMessage(base);
    expect(requests[2].model).toBe("commit-model");
    expect(requests[2].messages[0].content).toBe(DEFAULT_COMMIT_MESSAGE_PROMPT);

    await resetServiceRole("commit-message");
    await generateProjectCommitMessage(base);
    expect(requests[3].model).toBe("default-model");
    expect(requests[3].messages[0].content).toBe(DEFAULT_COMMIT_MESSAGE_PROMPT);
    expect(run("rev-list", "--count", "HEAD").trim()).toBe("1");
  } finally {
    closeSpendStore();
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
    await model.close();
    await Promise.all([base, data].map((path) => rm(path, { recursive: true, force: true })));
  }
});
