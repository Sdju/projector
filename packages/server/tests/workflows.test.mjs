import { expect, test } from "vite-plus/test";
import { createChatRole } from "../modules/agent-roles/index.ts";
import { canvasStore } from "../modules/canvas/index.ts";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  answerWorkflowRun,
  canvasWorktree,
  extractReviewJson,
  forkWorkflow,
  getWorkflowCatalog,
  parseAgentReviewResult,
  readWorkflowRun,
  reconcileStaleWorkflowRuns,
  reviewDiffWorkflow,
  runSlotWorkflow,
  runWorkflowAndWait,
  setWorkflowDefaults,
  setProjectWorkflowTrust,
  startWorkflow,
  stopWorkflowRun,
  userWorkflowsDir,
  writeSlotOverride,
} from "../modules/workflows/index.ts";
import { resolveRunInput } from "../modules/workflows/input.ts";
import { readRunRecord, writeRunRecord } from "../modules/workflows/store.ts";
import { dataDir } from "../../core/modules/app-paths/index.ts";
import { truncatePreview } from "../modules/workflows/context-io.ts";
import { mergeWorkflowSelection } from "../modules/workflows/context-agent.ts";
import {
  answerJob,
  canvasRequestPending,
  closeHistoryStore,
  readJob,
  registerAgentBackend,
  settleJobWorktree,
} from "../modules/agent/index.ts";
import { projectorBackend } from "../modules/agents/projector/projector-backend.ts";
import { saveJob } from "../modules/agent/jobs-store.ts";
import { closeSpendStore } from "../modules/spend/index.ts";

test("large step previews preserve their object structure and truncate long strings", () => {
  const input = { role: "commit-message", prompt: "Последние коммиты\n" + "x".repeat(12_000) };
  const preview = truncatePreview(input);

  expect(preview).not.toBe(input);
  expect(preview.role).toBe("commit-message");
  expect(preview.prompt.length).toBeLessThan(8_000);
  expect(preview.prompt.endsWith("…")).toBe(true);
  expect(JSON.stringify(preview).length).toBeLessThan(8_100);
  expect(input.prompt).toHaveLength(12_018);
});

test("large step previews bound arrays and preserve their item values", () => {
  const preview = truncatePreview({
    files: Array.from({ length: 120 }, (_, index) => `a-${index}`),
  });
  expect(preview.files).toHaveLength(101);
  expect(preview.files[0]).toBe("a-0");
  expect(preview.files.at(-1)).toBe("… ещё 20");
});

async function withTempEnv(fn) {
  const previousXdg = process.env.XDG_DATA_HOME;
  const xdg = await mkdtemp(join(tmpdir(), "projector-wf-xdg-"));
  const repo = await mkdtemp(join(tmpdir(), "projector-wf-repo-"));
  process.env.XDG_DATA_HOME = xdg;
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Workflow Test");
  git("config", "user.email", "wf@example.test");
  await writeFile(join(repo, "README.md"), "# Test\n");
  git("add", "README.md");
  git("commit", "-q", "-m", "chore: initial commit");

  const projectId = "wf-test-project";
  await mkdir(dataDir(), { recursive: true });
  await writeFile(
    join(dataDir(), "projects.json"),
    JSON.stringify({ projects: [{ id: projectId, name: "WF Test", path: repo, commands: [] }] }),
  );

  try {
    await fn({ xdg, repo, projectId, git });
  } finally {
    closeHistoryStore();
    closeSpendStore();
    if (previousXdg === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previousXdg;
    // A completed job can still be flushing its journal. The suite owns the isolated XDG tree.
    await rm(repo, { recursive: true, force: true });
  }
}

test("workflow defaults are project-scoped, validated and overridden by explicit input", async () => {
  await withTempEnv(async ({ projectId }) => {
    const workflowId = "user/options";
    await mkdir(userWorkflowsDir(), { recursive: true });
    await writeFile(
      join(userWorkflowsDir(), "options.ts"),
      `import {defineWorkflow,z} from "@ai-projector/workflow-api";
    export default defineWorkflow({
      id:"user/options", title:"Options",
      input:z.object({backend:z.string().default("").meta({"x-projector-options":"agent"}), focus:z.string().default("").meta({"x-projector-control":"textarea"})}),
      async run(ctx,input){return input}
    });`,
    );
    const descriptor = async (id) =>
      (await getWorkflowCatalog(id)).workflows.find((w) => w.id === workflowId);
    const defaults = { backend: "agent-a", focus: "first\nsecond" };
    await setWorkflowDefaults(workflowId, projectId, defaults);
    expect(await descriptor(projectId)).toMatchObject({
      savedInput: defaults,
      inputSchema: {
        properties: {
          backend: { "x-projector-options": "agent" },
          focus: { "x-projector-control": "textarea" },
        },
      },
    });
    expect((await descriptor(undefined)).savedInput).toBeUndefined();
    await expect(setWorkflowDefaults(workflowId, projectId, { backend: false })).rejects.toThrow();
    const run = async (input) =>
      (await runWorkflowAndWait({ workflowId, projectId, input })).output;
    expect(await run()).toEqual(defaults);
    expect(await run({ focus: "" })).toEqual({ ...defaults, focus: "" });
    await setWorkflowDefaults(workflowId, projectId, null);
    expect(await run({})).toEqual({ backend: "", focus: "" });
  });
});

test("executes user TS workflow with steps, parallel branches, git/fs, ask and resume", async () => {
  await withTempEnv(async ({ repo, projectId }) => {
    const scriptsDir = userWorkflowsDir();
    await mkdir(scriptsDir, { recursive: true });
    await writeFile(
      join(scriptsDir, "demo.ts"),
      `import { defineWorkflow, z } from "@ai-projector/workflow-api";

      export default defineWorkflow({
        id: "user/demo",
        title: "Demo TS Workflow",
        input: z.object({
          tag: z.string().default("default").meta({title: "Метка"}),
          count: z.string().transform(Number).optional(),
        }).default({ tag: "default" }),
        async run(ctx, input) {
          const commits = await ctx.step("read-log", async () => {
            const log = await ctx.git.log({ limit: 3 });
            return log.map((c) => c.subject);
          });
          const pair = await ctx.parallel({
            readme: () => ctx.fs.read("README.md"),
            branch: () => ctx.git.branch(),
          });
          const note = await ctx.ask({ id: "note", prompt: "Добавьте заметку" });
          return {
            tag: input.tag,
            commits,
            branch: pair.branch,
            readme: pair.readme.trim(),
            note,
          };
        },
      });\n`,
    );

    const catalog = await getWorkflowCatalog(projectId);
    expect(
      catalog.workflows.find((w) => w.id === "builtin/commit-message")?.inputSchema,
    ).toMatchObject({
      default: { stageAll: false },
      properties: { stageAll: { type: "boolean", default: false } },
    });
    expect(catalog.workflows.find((w) => w.id === "builtin/review")?.inputSchema).toMatchObject({
      properties: {
        focus: { "x-projector-control": "textarea", default: "" },
        backend: { "x-projector-options": "agent", default: "" },
        role: { "x-projector-options": "chat-role", default: "" },
        router: { "x-projector-options": "router", default: "" },
      },
    });
    expect(catalog.workflows.find((w) => w.id === "user/demo")).toMatchObject({
      trusted: true,
      inputSchema: {
        type: "object",
        properties: {
          tag: { title: "Метка", type: "string", default: "default" },
          count: { type: "string" },
        },
      },
    });
    await expect(
      startWorkflow({ workflowId: "user/demo", projectId, input: { tag: false } }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/^tag:/),
    });

    const started = await startWorkflow({
      workflowId: "user/demo",
      projectId,
      input: { tag: "v1" },
    });

    // Wait until workflow enters needs-user on ctx.ask
    let current = started;
    for (let i = 0; i < 40; i++) {
      current = (await readWorkflowRun(started.id)) ?? current;
      if (current.status === "needs-user") break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(current.status).toBe("needs-user");
    expect(current.pending?.prompt).toBe("Добавьте заметку");

    await answerWorkflowRun(started.id, "Готово!");

    let finished = current;
    for (let i = 0; i < 40; i++) {
      finished = (await readWorkflowRun(started.id)) ?? finished;
      if (finished.status === "done") break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(finished.status).toBe("done");
    expect(finished.output).toEqual({
      tag: "v1",
      commits: ["chore: initial commit"],
      branch: "main",
      readme: "# Test",
      note: "Готово!",
    });
    expect(finished.steps.some((s) => s.id === "read-log" && s.status === "done")).toBe(true);
    expect(finished.steps.some((s) => s.parentId && s.branch === "readme")).toBe(true);

    // Resume from step "note" — "read-log" and "parallel-1" should be cached
    const resumed = await startWorkflow({
      workflowId: "user/demo",
      projectId,
      input: { tag: "v2" },
      resumeFromRunId: finished.id,
      fromStepId: "note",
    });
    for (let i = 0; i < 40; i++) {
      const snap = await readWorkflowRun(resumed.id);
      if (snap?.status === "needs-user") break;
      await new Promise((r) => setTimeout(r, 25));
    }
    await answerWorkflowRun(resumed.id, "Повтор!");
    let resumedDone = await readWorkflowRun(resumed.id);
    for (let i = 0; i < 40; i++) {
      resumedDone = await readWorkflowRun(resumed.id);
      if (resumedDone?.status === "done") break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(resumedDone?.status).toBe("done");
    expect(resumedDone?.steps.find((s) => s.id === "read-log")?.cached).toBe(true);
    expect(resumedDone?.output).toMatchObject({ tag: "v2", note: "Повтор!" });

    // FS guard blocks reading .env
    await writeFile(join(repo, ".env"), "SECRET=1\n");
    await writeFile(
      join(scriptsDir, "bad-fs.ts"),
      `export default {
        id: "user/bad-fs",
        title: "Bad FS",
        async run(ctx) {
          return ctx.fs.read(".env");
        },
      };\n`,
    );
    await expect(
      runWorkflowAndWait({ workflowId: "user/bad-fs", projectId }),
    ).rejects.toMatchObject({ status: 500 });
  });
});

test("enforces project trust for .projector/workflows and supports slot override & fork", async () => {
  await withTempEnv(async ({ repo, projectId }) => {
    const projectWfDir = join(repo, ".projector", "workflows");
    await mkdir(projectWfDir, { recursive: true });
    const file = join(projectWfDir, "commit.ts");
    await writeFile(
      file,
      `import { z } from "@ai-projector/workflow-api";
      export default {
        id: "project/custom-commit",
        title: "Custom Commit",
        slot: "git.commitMessage",
        input: z.object({ notes: z.string().optional() }).default({}),
        launchForm: {
          submitLabel: "Сформировать сообщение",
          fields: [{ name: "notes", label: "Заметки", type: "textarea", initial: "" }],
        },
        async run(ctx) {
          const log = await ctx.git.log({ limit: 1 });
          return "feat: after " + (log[0]?.subject ?? "init");
        },
      };\n`,
    );

    // Before trust: visible as untrusted, cannot execute
    const before = await getWorkflowCatalog(projectId);
    expect(before.projectTrust?.present).toBe(true);
    expect(before.projectTrust?.trusted).toBe(false);
    expect(before.workflows.find((w) => w.id === "project/commit")?.launchForm).toBeUndefined();
    expect(before.workflows.find((w) => w.id === "project/commit")?.inputSchema).toBeUndefined();
    await expect(
      runWorkflowAndWait({ workflowId: "project/commit", projectId }),
    ).rejects.toMatchObject({ status: 403 });

    // Trust project workflows
    await setProjectWorkflowTrust(projectId, true);
    const trustedCatalog = await getWorkflowCatalog(projectId);
    expect(trustedCatalog.projectTrust?.trusted).toBe(true);
    expect(
      trustedCatalog.workflows.find((w) => w.id === "project/custom-commit")?.inputSchema,
    ).toMatchObject({
      properties: { notes: { type: "string" } },
    });
    expect(
      trustedCatalog.workflows.find((w) => w.id === "project/custom-commit")?.launchForm,
    ).toEqual({
      submitLabel: "Сформировать сообщение",
      fields: [{ name: "notes", label: "Заметки", type: "textarea", initial: "" }],
    });

    // Override git.commitMessage slot and run it
    await writeSlotOverride("git.commitMessage", "project/custom-commit");
    const slotResult = await runSlotWorkflow("git.commitMessage", { projectId });
    expect(slotResult.output).toBe("feat: after chore: initial commit");

    // Modifying the file revokes trust immediately
    await writeFile(
      file,
      `export default { id: "project/custom-commit", title: "Changed", run: () => "x" };\n`,
    );
    const revokedCatalog = await getWorkflowCatalog(projectId);
    expect(revokedCatalog.projectTrust?.trusted).toBe(false);
    expect(revokedCatalog.projectTrust?.revoked).toBe(true);

    // Fork builtin commit-message into user directory
    const forked = await forkWorkflow({
      sourceId: "builtin/commit-message",
      target: "user",
      fileName: "my-commit",
      newId: "user/my-commit",
    });
    expect(forked.workflowId).toBe("user/my-commit");
    const afterFork = await getWorkflowCatalog(projectId);
    expect(afterFork.workflows.some((w) => w.id === "user/my-commit")).toBe(true);
  });
});

test("supports sub-workflows via ctx.workflow and ctx.slot, needs-user bubbling, cycle guard, and cascade stop", async () => {
  await withTempEnv(async ({ projectId }) => {
    const scriptsDir = userWorkflowsDir();
    await mkdir(scriptsDir, { recursive: true });

    await writeFile(
      join(scriptsDir, "child-format.ts"),
      `import { defineWorkflow, z } from "@ai-projector/workflow-api";

      export default defineWorkflow({
        id: "user/child-format",
        title: "Форматирование",
        input: z.object({ text: z.string() }),
        output: z.string(),
        async run(ctx, input) {
          const prefix = await ctx.ask({ id: "prefix", prompt: "Префикс?" });
          return prefix + ": " + input.text.toUpperCase();
        },
      });\n`,
    );

    await writeFile(
      join(scriptsDir, "slot-review.ts"),
      `import { defineWorkflow } from "@ai-projector/workflow-api";

      export default defineWorkflow({
        id: "user/slot-review",
        title: "Слот ревью",
        slot: "review.diff",
        async run(ctx, input) {
          return { ok: true, reviewed: input };
        },
      });\n`,
    );

    await writeFile(
      join(scriptsDir, "parent.ts"),
      `import { defineWorkflow } from "@ai-projector/workflow-api";

      export default defineWorkflow({
        id: "user/parent",
        title: "Родительский workflow",
        async run(ctx, input) {
          const formatted = await ctx.workflow("user/child-format", { text: input.text }, { id: "format" });
          const review = await ctx.slot("review.diff", { formatted }, { id: "review" });
          return { formatted, review };
        },
      });\n`,
    );

    await writeSlotOverride("review.diff", "user/slot-review");

    // 1. Start parent -> child enters needs-user -> parent also shows needs-user
    const started = await startWorkflow({
      workflowId: "user/parent",
      projectId,
      input: { text: "hello" },
    });

    let parentSnap = started;
    for (let i = 0; i < 60; i++) {
      parentSnap = (await readWorkflowRun(started.id)) ?? parentSnap;
      if (parentSnap.status === "needs-user" && parentSnap.steps[0]?.childRunId) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(parentSnap.status).toBe("needs-user");
    const formatStep = parentSnap.steps.find((s) => s.id === "format");
    expect(formatStep?.kind).toBe("workflow");
    expect(formatStep?.childWorkflowId).toBe("user/child-format");
    expect(formatStep?.childRunId).toBeTruthy();

    const childSnap = await readWorkflowRun(formatStep.childRunId);
    expect(childSnap?.parentRunId).toBe(started.id);
    expect(childSnap?.parentStepId).toBe("format");
    expect(childSnap?.status).toBe("needs-user");

    // Answer child -> parent finishes both ctx.workflow and ctx.slot
    await answerWorkflowRun(formatStep.childRunId, "DONE");
    let finished = parentSnap;
    for (let i = 0; i < 60; i++) {
      finished = (await readWorkflowRun(started.id)) ?? finished;
      if (finished.status === "done") break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(finished.status).toBe("done");
    expect(finished.output).toEqual({
      formatted: "DONE: HELLO",
      review: { ok: true, reviewed: { formatted: "DONE: HELLO" } },
    });
    const reviewStep = finished.steps.find((s) => s.id === "review");
    expect(reviewStep?.kind).toBe("workflow");
    expect(reviewStep?.childWorkflowId).toBe("user/slot-review");
    expect(reviewStep?.childRunId).toBeTruthy();

    // 2. Resume from "review" step reuses cached output of "format" without asking again
    const resumed = await runWorkflowAndWait({
      workflowId: "user/parent",
      projectId,
      input: { text: "ignored" },
      resumeFromRunId: finished.id,
      fromStepId: "review",
    });
    expect(resumed.run.steps.find((s) => s.id === "format")?.cached).toBe(true);
    expect(resumed.output).toEqual({
      formatted: "DONE: HELLO",
      review: { ok: true, reviewed: { formatted: "DONE: HELLO" } },
    });

    // 3. Cascade stop: stopping parent stops waiting child
    const toStop = await startWorkflow({
      workflowId: "user/parent",
      projectId,
      input: { text: "cancel" },
    });
    let waitSnap = toStop;
    for (let i = 0; i < 60; i++) {
      waitSnap = (await readWorkflowRun(toStop.id)) ?? waitSnap;
      if (waitSnap.status === "needs-user" && waitSnap.steps[0]?.childRunId) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    const childToStopId = waitSnap.steps[0].childRunId;
    const stoppedParent = await stopWorkflowRun(toStop.id);
    expect(stoppedParent.status).toBe("stopped");
    const stoppedChild = await readWorkflowRun(childToStopId);
    expect(stoppedChild?.status).toBe("stopped");

    // 4. Cycle detection: A -> B -> A fails cleanly
    await writeFile(
      join(scriptsDir, "cycle-a.ts"),
      `export default {
        id: "user/cycle-a",
        title: "Cycle A",
        run: (ctx) => ctx.workflow("user/cycle-b"),
      };\n`,
    );
    await writeFile(
      join(scriptsDir, "cycle-b.ts"),
      `export default {
        id: "user/cycle-b",
        title: "Cycle B",
        run: (ctx) => ctx.workflow("user/cycle-a"),
      };\n`,
    );
    await expect(runWorkflowAndWait({ workflowId: "user/cycle-a", projectId })).rejects.toThrow(
      /циклический вызов workflow/i,
    );
  });
});

test("reconciles orphaned workflow records after a restart and lets stop finish them", async () => {
  await withTempEnv(async ({ projectId, repo }) => {
    const scriptsDir = userWorkflowsDir();
    await mkdir(scriptsDir, { recursive: true });
    await writeFile(
      join(scriptsDir, "hold.ts"),
      `export default { id: "user/hold", title: "Hold", run: (ctx) => ctx.ask({ id: "note", prompt: "wait" }) };\n`,
    );
    const live = await startWorkflow({ workflowId: "user/hold", projectId });
    let current = live;
    for (let i = 0; i < 40; i++) {
      current = (await readWorkflowRun(live.id)) ?? current;
      if (current.status === "needs-user") break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(current.status).toBe("needs-user");

    const now = Date.now();
    await saveJob({
      id: "bbbbbbbbbbbb",
      backend: "projector",
      task: "Publish release",
      projectId,
      cwd: repo,
      unattended: true,
      status: "running",
      rev: 1,
      createdAt: now - 30_000,
      startedAt: now - 30_000,
      result: "",
      files: [],
      pending: [],
      messageId: "msg-1",
      origin: "workflow:aaaaaaaaaaaa",
    });
    const orphan = {
      id: "aaaaaaaaaaaa",
      workflowId: "user/orphan",
      workflowTitle: "Orphan",
      projectId,
      status: "running",
      rev: 3,
      createdAt: now - 60_000,
      startedAt: now - 60_000,
      steps: [
        {
          id: "publish",
          label: "Publish",
          kind: "agent",
          status: "running",
          startedAt: now - 30_000,
          jobId: "bbbbbbbbbbbb",
        },
      ],
    };
    const waiting = {
      id: "cccccccccccc",
      workflowId: "user/waiting",
      workflowTitle: "Waiting",
      projectId,
      status: "needs-user",
      rev: 2,
      createdAt: now - 40_000,
      startedAt: now - 40_000,
      pending: { stepId: "ask", prompt: "Продолжить?", createdAt: now - 10_000 },
      steps: [
        {
          id: "ask",
          label: "Ask",
          kind: "ask",
          status: "needs-user",
          startedAt: now - 10_000,
        },
      ],
    };
    await writeRunRecord(orphan);
    await writeRunRecord(waiting);

    expect(await reconcileStaleWorkflowRuns()).toBe(2);
    expect((await readWorkflowRun(live.id))?.status).toBe("needs-user");
    const failed = await readWorkflowRun(orphan.id);
    expect(failed).toMatchObject({
      status: "error",
      error: "Запуск прервался при перезапуске сервера",
    });
    expect(failed?.steps[0]).toMatchObject({
      status: "error",
      error: "Запуск прервался при перезапуске сервера",
    });
    expect(failed?.endedAt).toEqual(expect.any(Number));
    expect((await readJob("bbbbbbbbbbbb"))?.job.status).toBe("stopped");
    expect((await readWorkflowRun(waiting.id))?.status).toBe("error");
    expect(await reconcileStaleWorkflowRuns()).toBe(0);

    const zombieChild = {
      id: "eeeeeeeeeeee",
      workflowId: "user/zombie-child",
      workflowTitle: "Zombie child",
      projectId,
      parentRunId: "dddddddddddd",
      parentStepId: "sub",
      status: "running",
      rev: 1,
      createdAt: now,
      startedAt: now,
      steps: [
        {
          id: "child-work",
          label: "Child work",
          kind: "shell",
          status: "running",
          startedAt: now,
        },
      ],
    };
    const zombie = {
      id: "dddddddddddd",
      workflowId: "user/zombie",
      workflowTitle: "Zombie",
      projectId,
      status: "running",
      rev: 1,
      createdAt: now,
      startedAt: now,
      steps: [
        {
          id: "sub",
          label: "Sub",
          kind: "workflow",
          status: "running",
          startedAt: now,
          childRunId: zombieChild.id,
          childWorkflowId: zombieChild.workflowId,
        },
      ],
    };
    await writeRunRecord(zombieChild);
    await writeRunRecord(zombie);
    const stopped = await stopWorkflowRun(zombie.id);
    expect(stopped.status).toBe("stopped");
    expect(stopped.steps[0]?.status).toBe("error");
    const stoppedChild = await readWorkflowRun(zombieChild.id);
    expect(stoppedChild?.status).toBe("stopped");
    expect(stoppedChild?.steps[0]?.status).toBe("error");
    expect((await stopWorkflowRun(orphan.id)).status).toBe("error");
    expect((await stopWorkflowRun(live.id)).status).toBe("stopped");
  });
});

test("merges role selection with dynamic provider, model, thinking and thinkingBudget overrides", () => {
  registerAgentBackend(projectorBackend, { asDefault: false });
  expect(
    mergeWorkflowSelection(
      "projector",
      { provider: "openai:gpt-4.1-mini", thinking: "low", custom: "keep" },
      { model: "gpt-5", thinking: "high", thinkingBudget: 8192 },
    ),
  ).toEqual({
    provider: "openai:gpt-5",
    model: "gpt-5",
    thinking: "high",
    thinkingBudget: "8192",
    custom: "keep",
  });

  expect(mergeWorkflowSelection("projector", undefined, { thinking: "high" })).toEqual({
    thinking: "high",
  });

  expect(
    mergeWorkflowSelection(
      "claude-code",
      { model: "claude-sonnet-4-6" },
      { model: "claude-opus-4-6", thinking: "high" },
    ),
  ).toEqual({
    model: "claude-opus-4-6",
    thinking: "high",
    effort: "high",
  });

  expect(
    mergeWorkflowSelection("claude-code", undefined, {
      thinking: "high",
      selection: { effort: "max" },
    }),
  ).toEqual({
    thinking: "high",
    effort: "max",
  });
});

test("supports ctx.dag fan-out/fan-in, parallel branchCtx, explicit after, and DAG cycle guard", async () => {
  await withTempEnv(async ({ projectId }) => {
    const scriptsDir = userWorkflowsDir();
    await mkdir(scriptsDir, { recursive: true });

    await writeFile(
      join(scriptsDir, "diamond.ts"),
      `import { defineWorkflow } from "@ai-projector/workflow-api";

      export default defineWorkflow({
        id: "user/diamond",
        title: "Diamond DAG",
        async run(ctx) {
          const dag = await ctx.dag({
            plan: {
              label: "План",
              run: () => ({ topic: "auth" }),
            },
            tests: {
              label: "Тесты",
              after: ["plan"],
              run: async ({ plan }) => {
                await new Promise((r) => setTimeout(r, 20));
                return "tests:" + plan.topic;
              },
            },
            impl: {
              label: "Реализация",
              after: ["plan"],
              run: async ({ plan }) => {
                await new Promise((r) => setTimeout(r, 20));
                return "impl:" + plan.topic;
              },
            },
            review: {
              label: "Ревью",
              after: ["tests", "impl"],
              run: ({ tests, impl }) => tests + " + " + impl,
            },
          });

          const nested = await ctx.parallel(
            {
              left: (bctx) => bctx.step("check-left", () => "L"),
              right: (bctx) => bctx.step("check-right", () => "R"),
            },
            { id: "verify", after: ["review"] },
          );

          return { review: dag.review, nested };
        },
      });\n`,
    );

    const { run, output } = await runWorkflowAndWait({
      workflowId: "user/diamond",
      projectId,
    });
    expect(output).toEqual({
      review: "tests:auth + impl:auth",
      nested: { left: "L", right: "R" },
    });

    const testsStep = run.steps.find((s) => s.id === "tests");
    const implStep = run.steps.find((s) => s.id === "impl");
    const reviewStep = run.steps.find((s) => s.id === "review");
    const verifyStep = run.steps.find((s) => s.id === "verify");
    const nestedLeft = run.steps.find((s) => s.id === "verify/left/check-left");

    expect(testsStep?.dependsOn).toEqual(["plan"]);
    expect(implStep?.dependsOn).toEqual(["plan"]);
    expect(reviewStep?.dependsOn).toEqual(["tests", "impl"]);
    expect(verifyStep?.dependsOn).toEqual(["review"]);
    expect(nestedLeft?.parentId).toBe("verify/left");

    // Cycle in ctx.dag is rejected cleanly
    await writeFile(
      join(scriptsDir, "dag-cycle.ts"),
      `export default {
        id: "user/dag-cycle",
        title: "DAG Cycle",
        run: (ctx) =>
          ctx.dag({
            a: { after: ["b"], run: () => 1 },
            b: { after: ["a"], run: () => 2 },
          }),
      };\n`,
    );
    await expect(runWorkflowAndWait({ workflowId: "user/dag-cycle", projectId })).rejects.toThrow(
      /Обнаружен цикл в ctx\.dag/i,
    );
  });
});

test("supports ctx.loop with developer/reviewer iterations, early exit, and maxIterations cap", async () => {
  await withTempEnv(async ({ projectId }) => {
    const scriptsDir = userWorkflowsDir();
    await mkdir(scriptsDir, { recursive: true });

    await writeFile(
      join(scriptsDir, "dev-review-loop.ts"),
      `import { defineWorkflow } from "@ai-projector/workflow-api";

      export default defineWorkflow({
        id: "user/dev-review-loop",
        title: "Dev Review Loop",
        async run(ctx, input) {
          return ctx.loop({
            id: "review-cycle",
            maxIterations: input.maxIterations,
            initial: { count: 0 },
            async run(state, iterCtx, iteration) {
              const draft = await iterCtx.step("dev", () => state.count + 1);
              const ok = await iterCtx.step("review", () => iteration >= input.passAt);
              return ok ? { done: true, value: { count: draft } } : { next: { count: draft } };
            },
          });
        },
      });\n`,
    );

    // Early exit on iteration 2 of 4
    const passed = await runWorkflowAndWait({
      workflowId: "user/dev-review-loop",
      projectId,
      input: { maxIterations: 4, passAt: 2 },
    });
    expect(passed.output).toEqual({ value: { count: 2 }, iterations: 2, exhausted: false });
    expect(passed.run.steps.find((s) => s.id === "review-cycle")?.kind).toBe("loop");
    expect(passed.run.steps.find((s) => s.id === "review-cycle/iter-1/review")?.dependsOn).toEqual([
      "review-cycle/iter-1/dev",
    ]);
    expect(passed.run.steps.find((s) => s.id === "review-cycle/iter-2/review")?.dependsOn).toEqual([
      "review-cycle/iter-2/dev",
    ]);
    expect(passed.run.steps.find((s) => s.id === "review-cycle/iter-3")).toBeUndefined();

    // Exhausted when condition never passes
    const exhausted = await runWorkflowAndWait({
      workflowId: "user/dev-review-loop",
      projectId,
      input: { maxIterations: 2, passAt: 10 },
    });
    expect(exhausted.output).toEqual({ value: { count: 2 }, iterations: 2, exhausted: true });
  });
});

test("reloads edited ESM workflow files without restarting the server", async () => {
  await withTempEnv(async ({ projectId }) => {
    const scriptsDir = userWorkflowsDir();
    await mkdir(scriptsDir, { recursive: true });
    const filePath = join(scriptsDir, "hot-reload.ts");

    await writeFile(
      filePath,
      `import { defineWorkflow } from "@ai-projector/workflow-api";
      export default defineWorkflow({
        id: "user/hot-reload",
        title: "Hot Reload v1",
        async run() {
          return { version: 1 };
        },
      });\n`,
    );

    const first = await runWorkflowAndWait({ workflowId: "user/hot-reload", projectId });
    expect(first.output).toEqual({ version: 1 });

    await writeFile(
      filePath,
      `import { defineWorkflow } from "@ai-projector/workflow-api";
      export default defineWorkflow({
        id: "user/hot-reload",
        title: "Hot Reload v2",
        async run() {
          return { version: 2 };
        },
      });\n`,
    );

    const catalog = await getWorkflowCatalog(projectId);
    expect(catalog.workflows.find((w) => w.id === "user/hot-reload")?.title).toBe("Hot Reload v2");

    const second = await runWorkflowAndWait({ workflowId: "user/hot-reload", projectId });
    expect(second.output).toEqual({ version: 2 });
  });
});

test("supports ctx.agent fresh and continueJobId modes inside ctx.loop", async () => {
  const backendId = "wf-loop-agent-probe";
  const calls = [];
  let sessionSeq = 0;

  registerAgentBackend({
    id: backendId,
    label: "Workflow Loop Agent Probe",
    capabilities: { hosted: true },
    async run(options) {
      const sessionId = options.sessionId ?? `sess-${++sessionSeq}`;
      calls.push({
        message: options.message,
        sessionId: options.sessionId,
        assignedSessionId: sessionId,
      });
      options.emit("session", { id: sessionId });
      if (options.message === "implement feature") {
        options.emit("tool", { id: "edit", name: "write_file", input: { path: "feature.ts" } });
        options.emit("usage", { model: "resolved", input: 8, output: 4, cost: 0 });
      }
      options.emit("done", { text: `reply:${sessionId}:${options.message}` });
    },
  });

  await withTempEnv(async ({ projectId }) => {
    const scriptsDir = userWorkflowsDir();
    await mkdir(scriptsDir, { recursive: true });
    await writeFile(
      join(scriptsDir, "agent-loop.ts"),
      `import { defineWorkflow } from "@ai-projector/workflow-api";

        export default defineWorkflow({
          id: "user/agent-loop",
          title: "Agent Loop Modes",
          async run(ctx) {
            return ctx.loop({
              id: "dev-review",
              maxIterations: 2,
              initial: { devJobId: undefined as string | undefined, reviewJobIds: [] as string[] },
              async run(state, iterCtx, iteration) {
                const dev = await iterCtx.agent({
                  id: "dev",
                  backend: "${backendId}",
                  continueJobId: state.devJobId,
                  task: iteration === 1 ? "implement feature" : "fix review notes",
                });
                const review = await iterCtx.agent({
                  id: "review",
                  backend: "${backendId}",
                  task: "review #" + iteration,
                });
                const nextState = {
                  devJobId: dev.jobId,
                  devSessionId: dev.sessionId,
                  devContinued: dev.continued,
                  reviewJobIds: [...state.reviewJobIds, review.jobId],
                  reviewContinued: review.continued,
                };
                return iteration >= 2
                  ? { done: true, value: nextState }
                  : { next: { devJobId: dev.jobId, reviewJobIds: nextState.reviewJobIds } };
              },
            });
          },
        });\n`,
    );

    const { run, output } = await runWorkflowAndWait({
      workflowId: "user/agent-loop",
      projectId,
    });

    const stored = await readRunRecord(run.id);
    const agents = stored.steps.filter((step) => step.kind === "agent");
    expect(agents[0]).toMatchObject({
      status: "done",
      endedAt: expect.any(Number),
      agent: { backend: backendId, files: ["feature.ts"] },
      usage: { model: "resolved", totalTokens: 12, costUsd: 0 },
    });
    expect(agents[2].usage.totalTokens).toBeUndefined();
    expect(agents[2].usage.costUsd).toBeUndefined();
    expect(output.iterations).toBe(2);
    expect(output.value.devContinued).toBe(true);
    expect(output.value.devSessionId).toBe(calls[0].assignedSessionId);
    expect(output.value.reviewContinued).toBe(false);
    // Reviewer started fresh every iteration -> distinct job IDs.
    expect(output.value.reviewJobIds).toHaveLength(2);
    expect(output.value.reviewJobIds[0]).not.toBe(output.value.reviewJobIds[1]);

    // Call 0: dev iter 1 (fresh), Call 1: review iter 1 (fresh),
    // Call 2: dev iter 2 (continued in dev's session), Call 3: review iter 2 (fresh).
    expect(calls).toHaveLength(4);
    expect(calls[0].sessionId).toBeUndefined();
    expect(calls[2].sessionId).toBe(calls[0].assignedSessionId);
    expect(calls[2].message).toBe("fix review notes");
    expect(calls[1].sessionId).toBeUndefined();
    expect(calls[3].sessionId).toBeUndefined();
  });
});

test("automates agent questions, permissions, retries, and allowFailure fallback", async () => {
  const backendId = "wf-automation-agent-probe";
  let rateLimitHits = 0;

  registerAgentBackend({
    id: backendId,
    label: "Workflow Automation Probe",
    capabilities: { hosted: true },
    async run(options) {
      if (options.message === "interactive-task") {
        const answers = await options.ask?.({
          title: "Выбор БД",
          questions: [
            {
              id: "db",
              question: "Какую БД использовать?",
              options: [
                { id: "sqlite", label: "SQLite" },
                { id: "postgres", label: "PostgreSQL" },
              ],
              multiple: false,
            },
          ],
        });
        const allowDanger = await options.approve?.({
          tool: "bash",
          title: "Запуск опасной команды",
          detail: "rm -rf /tmp/demo",
        });
        const allowSafe = await options.approve?.({
          tool: "read_file",
          title: "Чтение файла",
          detail: "README.md",
        });
        options.emit("done", {
          text: JSON.stringify({ answers, allowDanger, allowSafe }),
        });
        return;
      }

      if (options.message === "flaky-rate-limit") {
        rateLimitHits += 1;
        if (rateLimitHits === 1) {
          options.emit("error", {
            error: "Temporary transport failure",
            failure: {
              class: "transport_error",
              message: "Temporary transport failure",
              code: "ECONNRESET",
              retryable: true,
            },
          });
          return;
        }
        options.emit("done", { text: "recovered-on-attempt-2" });
        return;
      }

      if (options.message === "usage-limit-task") {
        if (options.selection?.model === "heavy-model") {
          options.emit("error", {
            error: "Usage limit reached",
            failure: {
              class: "usage_limit",
              message: "Usage limit reached",
              code: "http_429",
              retryable: true,
            },
          });
          return;
        }
        options.emit("done", { text: `ok-with-${options.selection?.model}` });
        return;
      }

      if (options.message === "non-retryable-auth") {
        options.emit("error", {
          error: "Invalid API key",
          failure: {
            class: "permission_error",
            message: "Invalid API key",
            code: "http_401",
            retryable: false,
          },
        });
        return;
      }

      options.emit("done", { text: "ok" });
    },
  });

  await withTempEnv(async ({ projectId }) => {
    const scriptsDir = userWorkflowsDir();
    await mkdir(scriptsDir, { recursive: true });
    await writeFile(
      join(scriptsDir, "agent-automation.ts"),
      `import { defineWorkflow, WorkflowAgentError } from "@ai-projector/workflow-api";

      export default defineWorkflow({
        id: "user/agent-automation",
        title: "Agent Automation",
        async run(ctx) {
          const interactive = await ctx.agent({
            id: "interactive",
            backend: "${backendId}",
            task: "interactive-task",
            onQuestion: (req) => (req.questions[0]?.id === "db" ? "postgres" : null),
            onPermission: (req) => ({ allow: req.tool !== "bash" }),
          });

          const retried = await ctx.agent({
            id: "retried",
            backend: "${backendId}",
            task: "flaky-rate-limit",
            retry: { attempts: 3, delayMs: 10, on: ["transport_error"] },
          });

          const primary = await ctx.agent({
            id: "primary",
            backend: "${backendId}",
            model: "heavy-model",
            task: "usage-limit-task",
            allowFailure: true,
          });

          const fallback =
            primary.status === "error" && primary.failure?.class === "usage_limit"
              ? await ctx.agent({
                  id: "fallback",
                  backend: "${backendId}",
                  model: "fast-model",
                  task: "usage-limit-task",
                })
              : primary;

          let authError = null;
          try {
            await ctx.agent({
              id: "auth-fail",
              backend: "${backendId}",
              task: "non-retryable-auth",
              retry: { attempts: 3, delayMs: 10 },
            });
          } catch (err) {
            if (err instanceof WorkflowAgentError) {
              authError = {
                class: err.failure?.class,
                attempts: err.attempts,
                hasJobId: Boolean(err.jobId),
              };
            } else {
              throw err;
            }
          }

          return {
            interactive: JSON.parse(interactive.result),
            retried: { result: retried.result, attempts: retried.attempts },
            primaryFailure: primary.failure?.class,
            fallbackResult: fallback.result,
            authError,
          };
        },
      });\n`,
    );

    const { output } = await runWorkflowAndWait({
      workflowId: "user/agent-automation",
      projectId,
    });

    expect(output.interactive).toEqual({
      answers: { db: ["postgres"] },
      allowDanger: false,
      allowSafe: true,
    });
    expect(output.retried).toEqual({
      result: "recovered-on-attempt-2",
      attempts: 2,
    });
    expect(output.primaryFailure).toBe("usage_limit");
    expect(output.fallbackResult).toBe("ok-with-fast-model");
    expect(output.authError).toEqual({
      class: "permission_error",
      attempts: 1,
      hasJobId: true,
    });
  });
});

test("Canvas workflow binds once, patches without a client and reattaches on step retry", async () => {
  await withTempEnv(async ({ projectId }) => {
    const store = canvasStore();
    try {
      const workflowId = "user/canvas";
      await mkdir(userWorkflowsDir(), { recursive: true });
      await writeFile(
        join(userWorkflowsDir(), "canvas.ts"),
        `import {defineWorkflow} from "@ai-projector/workflow-api";
 export default defineWorkflow({id:"user/canvas",title:"Review",async run(ctx){
 const write=text=>{ctx.canvas.patch({baseRevision:ctx.canvas.read().revision,upsert:[{id:"out",type:"text",text}]});return text};
 await ctx.step("prepare",()=>write("ready"));
 const answer=await ctx.ask({id:"approve",prompt:"Approve?"});
 return ctx.step("finish",()=>write(answer));
 }});`,
      );
      const { id } = store.create(projectId, {
        title: "Review",
        blocks: [{ type: "workflow", workflowId, id: "go", label: "Start", showAsk: true }],
      });
      const read = () => store.read(projectId, id);
      const options = { projectId, workflowId, canvas: { id, blockId: "go", baseRevision: 1 } };
      // A usePersist write after the tab read revision 1 must not block the launch.
      expect(store.patchData(projectId, id, { set: { scale: 2 } }).revision).toBe(2);
      const run = await startWorkflow(options);
      await expect.poll(() => run.pending?.stepId).toBe("approve");
      expect(read()).toMatchObject({ runs: { go: run.id }, revision: 4, data: { scale: 2 } });
      expect(read().blocks[1].text).toBe("ready");
      await expect(
        startWorkflow({ ...options, canvas: { ...options.canvas, baseRevision: 4 } }),
      ).rejects.toMatchObject({ status: 409 });
      const rev = run.rev;
      await expect(answerWorkflowRun(run.id, "old", rev - 1)).rejects.toMatchObject({
        status: 409,
      });
      await answerWorkflowRun(run.id, "yes", rev);
      await expect.poll(() => run.status).toBe("done");
      expect(read().blocks[1].text).toBe("yes");
      await expect.poll(async () => (await readWorkflowRun(run.id)) !== run).toBe(true);
      const next = await startWorkflow({
        projectId,
        workflowId,
        resumeFromRunId: run.id,
        fromStepId: "approve",
      });
      await expect.poll(() => next.pending?.stepId).toBe("approve");
      expect(next.steps[0].cached).toBe(true);
      expect(read()).toMatchObject({ runs: { go: next.id }, revision: 6 });
      await answerWorkflowRun(next.id, "again", next.rev);
      await expect.poll(() => next.status).toBe("done");
      expect(read().blocks[1].text).toBe("again");
      await expect.poll(async () => (await readWorkflowRun(next.id)) !== next).toBe(true);
      expect(store.patch(projectId, id, { baseRevision: 7, remove: ["go"] }).runs).toBeUndefined();
    } finally {
      store.close();
    }
  });
});

test("builtin/review is bound to review.diff slot, forkable, and runs agent review with snippets", async () => {
  let capturedTask = "";
  registerAgentBackend({
    id: "wf-review-agent",
    label: "Workflow Review Agent",
    available: () => true,
    capabilities: { modes: false, reasoning: false },
    async controls() {
      return [];
    },
    async run(options) {
      capturedTask = options.message;
      const response = [
        "Проверил изменения.",
        "```json",
        JSON.stringify(
          {
            summary: "Найдено одно замечание по проверке входных данных.",
            comments: [
              {
                path: "./src/calc.ts",
                from: 2,
                to: 2,
                text: "Нужна проверка деления на ноль.",
              },
              {
                path: "src/calc.ts",
                from: 2,
                to: 2,
                text: "Нужна проверка деления на ноль.",
              },
            ],
          },
          null,
          2,
        ),
        "```",
      ].join("\n");
      return {
        done: (async () => {
          options.emit("text", { text: response });
          options.emit("done", {});
        })(),
        stop() {},
      };
    },
  });

  await withTempEnv(async ({ projectId, repo }) => {
    const catalog = await getWorkflowCatalog(projectId);
    const builtin = catalog.workflows.find((item) => item.id === "builtin/review");
    expect(builtin).toMatchObject({
      id: "builtin/review",
      source: "builtin",
      slot: "review.diff",
      forkable: true,
    });
    expect(catalog.bindings.find((item) => item.slot === "review.diff")).toEqual({
      slot: "review.diff",
      workflowId: "builtin/review",
      override: false,
    });

    await mkdir(join(repo, "src"), { recursive: true });
    await writeFile(
      join(repo, "src", "calc.ts"),
      "export function divide(a: number, b: number) {\n  return a / b;\n}\n",
    );

    const defaults = { backend: "wf-review-agent", focus: "Сохранённый фокус" };
    await setWorkflowDefaults("builtin/review", projectId, defaults);
    const saved = async (id) =>
      (await getWorkflowCatalog(id)).workflows.find((w) => w.id === "builtin/review").savedInput;
    expect(await saved(projectId)).toEqual(defaults);
    expect(await saved(undefined)).toBeUndefined();
    expect(
      await resolveRunInput(reviewDiffWorkflow, projectId, { router: "fast" }, true),
    ).toMatchObject({ backend: "", router: "fast" });
    expect(await resolveRunInput(reviewDiffWorkflow, projectId, undefined, false)).toMatchObject({
      backend: "",
      focus: "",
    });
    await expect(
      setWorkflowDefaults("builtin/review", projectId, { scope: "unknown" }),
    ).rejects.toThrow();
    const { run, output } = await runSlotWorkflow("review.diff", {
      projectId,
      cwd: repo,
      input: {
        focus: "Проверь деление на ноль",
      },
    });

    expect(run.status).toBe("done");
    expect(run.input).toMatchObject({
      backend: "wf-review-agent",
      focus: "Проверь деление на ноль",
    });
    await setWorkflowDefaults("builtin/review", projectId, { router: "fast" });
    expect(await resolveRunInput(reviewDiffWorkflow, projectId, undefined, true)).toMatchObject({
      backend: "",
      router: "fast",
    });
    await setWorkflowDefaults("builtin/review", projectId, null);
    expect(await saved(projectId)).toBeUndefined();
    expect(run.workflowId).toBe("builtin/review");
    expect(run.steps.map((step) => step.id)).toEqual([
      "collect-git",
      "agent-review",
      "parse-review",
    ]);
    expect(capturedTask).toContain("src/calc.ts");
    expect(capturedTask).toContain("Проверь деление на ноль");
    expect(output.summary).toBe("Найдено одно замечание по проверке входных данных.");
    expect(output.jobId).toBeTruthy();
    expect(output.comments).toEqual([
      {
        path: "src/calc.ts",
        from: 2,
        to: 2,
        staged: false,
        snippet: "  return a / b;",
        text: "Нужна проверка деления на ноль.",
      },
    ]);

    // When staged changes exist, default scope ("auto") reviews only staged files and ignores unstaged ones
    execFileSync("git", ["-C", repo, "add", "src/calc.ts"], { encoding: "utf8" });
    await writeFile(join(repo, "src", "draft.ts"), "export const draft = 1;\n");
    capturedTask = "";
    const stagedRun = await runSlotWorkflow("review.diff", {
      projectId,
      cwd: repo,
      input: { backend: "wf-review-agent" },
    });
    expect(stagedRun.run.input.scope).toBe("auto");
    expect(capturedTask).toContain("src/calc.ts");
    expect(capturedTask).not.toContain("src/draft.ts");
    expect(stagedRun.output.comments[0]?.staged).toBe(true);

    const forked = await forkWorkflow({
      sourceId: "builtin/review",
      target: "user",
      fileName: "my-review",
      newId: "user/my-review",
    });
    expect(forked.workflowId).toBe("user/my-review");
    const afterFork = await getWorkflowCatalog(projectId);
    expect(afterFork.workflows.some((item) => item.id === "user/my-review")).toBe(true);
  });
});

test("extractReviewJson and parseAgentReviewResult handle fenced, plain text, and empty output", async () => {
  expect(extractReviewJson('Текст\n```json\n{"summary":"ok","comments":[]}\n```')).toEqual({
    summary: "ok",
    comments: [],
  });

  const plain = await parseAgentReviewResult("Проблем не обнаружено.", {
    scope: "all",
    files: [],
  });
  expect(plain).toEqual({ summary: "Проблем не обнаружено.", comments: [] });

  await expect(parseAgentReviewResult("   ", { scope: "all", files: [] })).rejects.toMatchObject({
    status: 502,
  });
});

test("Canvas task routes questions exclusively and resumes the same copy for review", async () => {
  const paths = [];
  registerAgentBackend({
    id: "wf-canvas-task",
    label: "Canvas",
    capabilities: { hosted: true },
    async run(options) {
      paths.push(options.cwd);
      const file = join(options.cwd, "draft.md");
      if (options.message === "write") {
        const answer = await options.ask({
          title: "Name",
          questions: [{ id: "name", question: "Name?", options: [], multiple: false }],
        });
        if (await options.approve({ tool: "write", title: "Write?", detail: "draft.md" }))
          await writeFile(file, answer.name[0]);
      }
      options.emit("done", { text: await readFile(file, "utf8") });
    },
  });
  await withTempEnv(async ({ repo, projectId }) => {
    const store = canvasStore();
    try {
      const workflowId = "user/canvas-task";
      await mkdir(userWorkflowsDir(), { recursive: true });
      await writeFile(
        join(userWorkflowsDir(), "task.ts"),
        `export default {
 id:"user/canvas-task", title:"Task",canvasTask:true,async run(ctx){
 await ctx.agent({backend:"wf-canvas-task",id:"writer",task:"write",isolate:false,
 onQuestion:q=>ctx.ask({prompt:q.title,id:"name"}),
 onPermission:p=>ctx.confirm(p.title,{id:"write"})});
 await ctx.ask({prompt:"Next?",id:"next"});
 return (await ctx.agent({backend:"wf-canvas-task",id:"review",task:"review",isolate:true})).result;
 }}`,
      );
      const { id } = store.create(projectId, {
        title: "Task",
        blocks: [{ type: "workflow", id: "go", workflowId, label: "Start", showAsk: true }],
      });
      const binding = { id, blockId: "go" };
      const start = () =>
        startWorkflow({
          projectId,
          workflowId,
          canvas: { ...binding, baseRevision: store.read(projectId, id).revision },
        });
      const run = await start();
      const wait = async (r, step) =>
        expect.poll(() => r.error || r.pending?.stepId, { timeout: 5000 }).toBe(step);
      await wait(run, "name");
      expect(paths[0]).not.toBe(repo);
      const jobId = run.steps[0].jobId;
      const { job } = await readJob(jobId);
      expect(job.canvasTask).toMatchObject(binding);
      expect(canvasRequestPending(job.pending[0].id)).toBe(true);
      await expect(answerJob(jobId, { text: "bypass" })).rejects.toThrow(/Canvas/);
      const rev = run.rev;
      await expect(answerWorkflowRun(run.id, "bypass", rev)).rejects.toMatchObject({ status: 409 });
      await expect(
        answerWorkflowRun(run.id, "bad", rev, { ...binding, blockId: "wrong" }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(answerWorkflowRun(run.id, "bad", rev - 1, binding)).rejects.toMatchObject({
        status: 409,
      });
      await answerWorkflowRun(run.id, "draft", rev, binding);
      await expect(answerWorkflowRun(run.id, "again", rev, binding)).rejects.toMatchObject({
        status: 409,
      });
      await wait(run, "write");
      await expect(answerJob(jobId, { allow: true })).rejects.toThrow(/Canvas/);
      await expect(answerWorkflowRun(run.id, "true", run.rev, binding)).rejects.toMatchObject({
        status: 400,
      });
      await answerWorkflowRun(run.id, "yes", run.rev, binding);
      await wait(run, "next");
      await stopWorkflowRun(run.id);
      const copy = run.taskWorktree.id;
      await expect(settleJobWorktree(jobId, "discard")).rejects.toThrow(/Canvas/);
      await expect(start()).rejects.toMatchObject({ status: 409 });
      const next = await startWorkflow({
        projectId,
        workflowId,
        resumeFromRunId: run.id,
        fromStepId: "next",
      });
      await wait(next, "next");
      await expect(canvasWorktree(run.id, binding, copy, "discard")).rejects.toMatchObject({
        status: 409,
      });
      await answerWorkflowRun(next.id, "ok", next.rev, binding);
      await expect.poll(() => next.error || next.status, { timeout: 5000 }).toBe("done");
      await expect.poll(async () => (await readWorkflowRun(next.id)) !== next).toBe(true);
      expect(paths).toEqual([paths[0], paths[0]]);
      expect(next.output).toBe("draft");
      expect((await canvasWorktree(next.id, binding, copy, "diff")).patch).toContain("+draft");
      await expect(readFile(join(repo, "draft.md"))).rejects.toMatchObject({ code: "ENOENT" });
      expect((await canvasWorktree(next.id, binding, copy, "merge")).removed).toBe(true);
      expect(await readFile(join(repo, "draft.md"), "utf8")).toBe("draft");
      await expect(canvasWorktree(next.id, binding, copy, "discard")).rejects.toMatchObject({
        status: 409,
      });
      expect((await readJob(jobId)).job.worktreeCleared).toBe(true);
      await expect(
        startWorkflow({ projectId, workflowId, resumeFromRunId: next.id }),
      ).rejects.toMatchObject({ status: 409 });
      const last = await start();
      expect(last.canvas.id).not.toBe(id);
      expect(store.read(projectId, id).runs.go).toBe(next.id);
      expect(store.read(projectId, last.canvas.id).runs.go).toBe(last.id);
      await wait(last, "name");
      await stopWorkflowRun(last.id);
      await expect
        .poll(async () => (await readJob(last.steps[0].jobId)).job.status)
        .toBe("stopped");
      expect(
        (await canvasWorktree(last.id, last.canvas, last.taskWorktree.id, "discard")).removed,
      ).toBe(true);
    } finally {
      store.close();
    }
  });
}, 20000);

test("Canvas team runs research, clarification, FIX and PASS in one worktree", async () => {
  const paths = [];
  const replies = [
    "План",
    "ASK: Какой статус?",
    "Фильтр",
    "FIX: пустой список",
    "Исправлено",
    "PASS: проверено",
  ];
  const prompts = [];
  registerAgentBackend({
    id: "wf-team",
    label: "Team",
    capabilities: { hosted: true },
    async run(options) {
      paths.push(options.cwd);
      prompts.push(options.message);
      if (paths.length === 3) {
        const allow = await options.approve({
          tool: "write",
          title: "Записать файл?",
          detail: "draft.md",
        });
        if (allow) await writeFile(join(options.cwd, "draft.md"), "Фильтр");
      }
      const reply = replies.shift();
      if (reply.startsWith("FIX:") || reply.startsWith("PASS:")) {
        const progress = "Проверяю diff и связанные файлы.";
        options.emit("text", { text: progress });
        options.emit("tool", { id: "read", name: "Read", input: {} });
        options.emit("tool-result", { id: "read", name: "Read", output: "ok" });
        options.emit("text", { text: reply.slice(0, 2) });
        options.emit("status", { phase: "thinking" });
        options.emit("text", { text: reply.slice(2) });
        options.emit("done", { text: progress + reply });
      } else options.emit("done", { text: reply });
    },
  });
  await withTempEnv(async ({ repo, projectId }) => {
    const store = canvasStore();
    try {
      for (const name of ["Middle", "Senior"])
        await createChatRole({ name, agent: "wf-team", selection: {} });
      const dir = join(repo, ".projector", "workflows");
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, "task-team.ts"),
        await readFile(new URL("../../../.projector/workflows/task-team.ts", import.meta.url)),
      );
      await setProjectWorkflowTrust(projectId, true);
      const workflowId = "project/task-team";
      const { id } = store.create(projectId, {
        title: "Команда",
        blocks: [
          {
            type: "workflow",
            id: "run",
            workflowId,
            label: "Решить",
            showAsk: true,
            showResult: true,
          },
        ],
      });
      const run = await startWorkflow({
        workflowId,
        projectId,
        input: { task: "Фильтр", route: "Комплексная" },
        canvas: { id, blockId: "run", baseRevision: 1, newTask: true },
      });
      expect(run.canvas.id).not.toBe(id);
      await expect
        .poll(() => run.error || run.pending?.prompt, { timeout: 5000 })
        .toContain("Какой статус?");
      await answerWorkflowRun(run.id, "Открытые", run.rev, run.canvas);
      await expect
        .poll(() => run.error || run.pending?.prompt, { timeout: 5000 })
        .toContain("draft.md");
      await answerWorkflowRun(run.id, "yes", run.rev, run.canvas);
      await expect.poll(() => run.error || run.status, { timeout: 8000 }).toBe("done");
      expect(run.output).toMatchObject({ approved: true, level: 4 });
      expect(paths).toHaveLength(6);
      expect(new Set(paths).size).toBe(1);
      expect(paths[0]).not.toBe(repo);
      expect(await readFile(join(paths[0], "draft.md"), "utf8")).toBe("Фильтр");
      expect(store.read(projectId, id).blocks[0].showResult).toBe(true);
      expect(store.read(projectId, run.canvas.id).blocks[0].showResult).toBe(false);
      expect(prompts[2]).toContain("Открытые");
      expect(prompts[4]).toContain("FIX: пустой список");
      expect(prompts[4]).not.toContain("Проверяю diff");
      expect(run.output.result).toBe("Исправлено\n\nPASS: проверено");
      expect(store.read(projectId, run.canvas.id).blocks).toContainEqual(
        expect.objectContaining({ id: "result", text: expect.stringContaining("PASS: проверено") }),
      );
      await canvasWorktree(run.id, run.canvas, run.taskWorktree.id, "discard");
    } finally {
      store.close();
    }
  });
}, 20000);
