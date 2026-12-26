import { expect, test } from "vite-plus/test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dataDir } from "../../core/modules/app-paths/index.ts";
import { os } from "../../core/modules/os/index.ts";
import { canvasStore } from "../modules/canvas/index.ts";
import {
  closeHistoryStore,
  registerAgentBackend,
  unregisterAgentBackend,
} from "../modules/agent/index.ts";
import { closeSpendStore } from "../modules/spend/index.ts";
import {
  controlWorkflowRun,
  readWorkflowRun,
  reconcileStaleWorkflowRuns,
  startWorkflow,
  userWorkflowsDir,
} from "../modules/workflows/index.ts";
import { workflowRunState } from "../modules/workflows/run-state.ts";
import { readRunRecordWithCheckpoints, writeRunRecord } from "../modules/workflows/store.ts";

async function withTempEnv(fn) {
  const previousXdg = process.env.XDG_DATA_HOME;
  const xdg = await mkdtemp(join(tmpdir(), "projector-wf-ctrl-xdg-"));
  const repo = await mkdtemp(join(tmpdir(), "projector-wf-ctrl-repo-"));
  process.env.XDG_DATA_HOME = xdg;
  const git = (...args) =>
    os.tools.execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Workflow Test");
  git("config", "user.email", "wf@example.test");
  await writeFile(join(repo, "README.md"), "# Test\n");
  git("add", "README.md");
  git("commit", "-q", "-m", "chore: initial commit");

  const projectId = "wf-ctrl-project";
  await mkdir(dataDir(), { recursive: true });
  await writeFile(
    join(dataDir(), "projects.json"),
    JSON.stringify({ projects: [{ id: projectId, name: "WF Ctrl", path: repo, commands: [] }] }),
  );

  try {
    await fn({ xdg, repo, projectId, git });
  } finally {
    closeHistoryStore();
    closeSpendStore();
    if (previousXdg === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previousXdg;
    await rm(repo, { recursive: true, force: true });
    await rm(xdg, { recursive: true, force: true });
  }
}

async function waitFor(predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await predicate();
    if (result) return result;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("Timed out waiting for condition");
}

test("cooperative pause stops at step boundary, resumes without duplicating completed steps, and survives stale reconciliation", async () => {
  await withTempEnv(async ({ projectId, xdg }) => {
    const logFile = join(xdg, "steps.log");
    await mkdir(userWorkflowsDir(), { recursive: true });
    await writeFile(
      join(userWorkflowsDir(), "pause-demo.ts"),
      `import { appendFile } from "node:fs/promises";
export default {
  id: "user/pause-demo",
  title: "Pause Demo",
  async run(ctx) {
    const a = await ctx.step("first", async () => {
      await appendFile(${JSON.stringify(logFile)}, "first\\n");
      await new Promise((r) => setTimeout(r, 60));
      return "A";
    });
    const b = await ctx.step("second", async () => {
      await appendFile(${JSON.stringify(logFile)}, "second\\n");
      return a + "+B";
    });
    return b;
  },
};
`,
    );

    const started = await startWorkflow({ workflowId: "user/pause-demo", projectId });
    await controlWorkflowRun(started.id, { action: "pause" });

    const paused = await waitFor(async () => {
      const current = await readWorkflowRun(started.id);
      return current?.status === "paused" ? current : null;
    });
    expect(paused.steps.map((s) => `${s.id}:${s.status}`)).toEqual(["first:done"]);
    expect((await readFile(logFile, "utf8")).trim().split("\n")).toEqual(["first"]);

    // Resume live run in place
    await controlWorkflowRun(started.id, { action: "resume" });
    const active = workflowRunState.active.get(started.id);
    const finished = active ? await active.done : await readWorkflowRun(started.id);
    expect(finished.status).toBe("done");
    expect(finished.output).toBe("A+B");
    expect((await readFile(logFile, "utf8")).trim().split("\n")).toEqual(["first", "second"]);

    // Now simulate server restart while paused: reconcileStaleWorkflowRuns must keep "paused"
    await writeFile(logFile, "");
    const started2 = await startWorkflow({ workflowId: "user/pause-demo", projectId });
    await controlWorkflowRun(started2.id, { action: "pause" });
    await waitFor(async () => {
      const current = await readWorkflowRun(started2.id);
      return current?.status === "paused" ? current : null;
    });
    // Simulate process restart by dropping the in-memory live entry and keeping paused state on disk
    const pausedOnDisk = await waitFor(async () => {
      const current = await readRunRecordWithCheckpoints(started2.id);
      return current?.status === "paused" ? current : null;
    });
    const live2 = workflowRunState.active.get(started2.id);
    workflowRunState.active.delete(started2.id);
    live2?.controller.abort();
    await live2?.done;
    await writeRunRecord(pausedOnDisk);
    expect((await readWorkflowRun(started2.id))?.status).toBe("paused");

    const reconciledCount = await reconcileStaleWorkflowRuns();
    expect(reconciledCount).toBe(0);
    expect((await readWorkflowRun(started2.id))?.status).toBe("paused");

    // change-executor with retry: false on a disk-paused run persists override without starting a new run
    const updatedPaused = await controlWorkflowRun(started2.id, {
      action: "change-executor",
      stepId: "second",
      executor: { model: "pro-2" },
      retry: false,
    });
    expect(updatedPaused.id).toBe(started2.id);
    expect(updatedPaused.status).toBe("paused");
    expect(updatedPaused.stepOverrides?.second).toEqual({ model: "pro-2" });

    // Resume from disk via checkpoints — "first" must NOT re-execute
    const resumed2 = await controlWorkflowRun(started2.id, { action: "resume" });
    const active2 = workflowRunState.active.get(resumed2.id);
    const done2 = active2 ? await active2.done : await readWorkflowRun(resumed2.id);
    expect(done2.status).toBe("done");
    expect(done2.output).toBe("A+B");
    expect(done2.stepOverrides?.second).toEqual({ model: "pro-2" });
    expect(done2.steps.find((s) => s.id === "first")?.cached).toBe(true);
    expect((await readFile(logFile, "utf8")).trim().split("\n")).toEqual(["first", "second"]);
  });
});

test("retryWorkflowStep does not duplicate completed steps, enforces idempotency and rev checks", async () => {
  await withTempEnv(async ({ projectId, xdg }) => {
    const logFile = join(xdg, "retry.log");
    await mkdir(userWorkflowsDir(), { recursive: true });
    await writeFile(
      join(userWorkflowsDir(), "retry-demo.ts"),
      `import { appendFile } from "node:fs/promises";
export default {
  id: "user/retry-demo",
  title: "Retry Demo",
  async run(ctx) {
    const a = await ctx.step("prep", async () => {
      await appendFile(${JSON.stringify(logFile)}, "prep\\n");
      return "prepared";
    });
    const b = await ctx.step("work", async () => {
      await appendFile(${JSON.stringify(logFile)}, "work\\n");
      return a + ":worked";
    });
    return b;
  },
};
`,
    );

    const run1 = await startWorkflow({ workflowId: "user/retry-demo", projectId });
    const done1 = await workflowRunState.active.get(run1.id).done;
    expect(done1.status).toBe("done");
    expect(done1.steps[0].attempts?.length).toBe(1);

    // Stale rev is rejected with 409
    await expect(
      controlWorkflowRun(done1.id, { action: "retry", fromStepId: "work", rev: done1.rev - 1 }),
    ).rejects.toMatchObject({ status: 409 });

    // Malformed payloads return 400 rather than 500
    await expect(
      controlWorkflowRun(done1.id, { action: "change-executor", executor: { model: "x" } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      controlWorkflowRun(done1.id, { action: "stop", requestId: 123 }),
    ).rejects.toMatchObject({ status: 400 });

    // Idempotent retry with requestId returns the same run without duplicating execution
    const [retryA, retryB] = await Promise.all([
      controlWorkflowRun(done1.id, {
        action: "retry",
        fromStepId: "work",
        rev: done1.rev,
        requestId: "req-retry-1",
      }),
      controlWorkflowRun(done1.id, {
        action: "retry",
        fromStepId: "work",
        rev: done1.rev,
        requestId: "req-retry-1",
      }),
    ]);
    expect(retryA.id).toBe(retryB.id);

    // Same requestId with different payload is rejected with 409
    await expect(
      controlWorkflowRun(done1.id, {
        action: "retry",
        fromStepId: "prep",
        rev: done1.rev,
        requestId: "req-retry-1",
      }),
    ).rejects.toMatchObject({ status: 409 });

    const doneRetry = await workflowRunState.active.get(retryA.id).done;
    expect(doneRetry.status).toBe("done");
    expect(doneRetry.steps.find((s) => s.id === "prep")?.cached).toBe(true);
    expect(doneRetry.steps.find((s) => s.id === "work")?.cached).toBeFalsy();
    // "prep" ran only once across both runs; "work" ran twice
    expect((await readFile(logFile, "utf8")).trim().split("\n")).toEqual(["prep", "work", "work"]);
  });
});

test("changeWorkflowExecutor switches agent backend/model on retry while reusing prior checkpoints and enforcing Canvas ownership", async () => {
  await withTempEnv(async ({ projectId, xdg }) => {
    const calls = [];
    const registerStub = (id) =>
      registerAgentBackend(
        {
          id,
          label: id,
          capabilities: { hosted: true },
          async run(options) {
            calls.push({ backend: id, model: options.selection?.model, task: options.message });
            options.emit("done", { text: `ok:${id}:${options.selection?.model ?? "default"}` });
          },
        },
        { asDefault: false },
      );
    registerStub("stub-junior");
    registerStub("stub-senior");
    try {
      const logFile = join(xdg, "exec.log");
      await mkdir(userWorkflowsDir(), { recursive: true });
      await writeFile(
        join(userWorkflowsDir(), "exec-demo.ts"),
        `import { appendFile } from "node:fs/promises";
export default {
  id: "user/exec-demo",
  title: "Exec Demo",
  async run(ctx) {
    const plan = await ctx.step("plan", async () => {
      await appendFile(${JSON.stringify(logFile)}, "plan\\n");
      return "plan-v1";
    });
    const res = await ctx.agent({
      id: "implement",
      backend: "stub-junior",
      task: "Implement " + plan,
    });
    return res.result;
  },
};
`,
      );

      const store = canvasStore();
      let doc;
      try {
        doc = store.create(projectId, {
          title: "Task",
          blocks: [{ id: "run", type: "workflow", workflowId: "user/exec-demo", label: "Run" }],
        });
      } finally {
        store.close();
      }

      const started = await startWorkflow({
        workflowId: "user/exec-demo",
        projectId,
        canvas: { id: doc.id, blockId: "run", baseRevision: doc.revision },
      });
      const done1 = await workflowRunState.active.get(started.id).done;
      expect(done1.status).toBe("done");
      expect(done1.output).toBe("ok:stub-junior:default");

      // Wrong Canvas binding is rejected
      await expect(
        controlWorkflowRun(done1.id, {
          action: "change-executor",
          stepId: "implement",
          executor: { backend: "stub-senior", model: "pro-1" },
          canvas: { id: doc.id, blockId: "other-block" },
        }),
      ).rejects.toMatchObject({ status: 409 });

      // Non-agent/llm step rejects change-executor with 400
      await expect(
        controlWorkflowRun(done1.id, {
          action: "change-executor",
          stepId: "plan",
          executor: { backend: "stub-senior" },
          canvas: { id: doc.id, blockId: "run" },
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Valid Canvas binding switches executor and re-runs only "implement"
      const switched = await controlWorkflowRun(done1.id, {
        action: "change-executor",
        stepId: "implement",
        executor: { backend: "stub-senior", model: "pro-1" },
        rev: done1.rev,
        requestId: "req-exec-1",
        canvas: { id: doc.id, blockId: "run" },
      });
      const done2 = await workflowRunState.active.get(switched.id).done;
      expect(done2.status).toBe("done");
      expect(done2.output).toBe("ok:stub-senior:pro-1");
      expect(done2.steps.find((s) => s.id === "plan")?.cached).toBe(true);
      expect(done2.steps.find((s) => s.id === "implement")?.executorOverride).toEqual({
        backend: "stub-senior",
        model: "pro-1",
      });
      expect(done2.steps.find((s) => s.id === "implement")?.attempts?.length).toBe(1);
      expect((await readFile(logFile, "utf8")).trim().split("\n")).toEqual(["plan"]);
      expect(calls).toEqual([
        { backend: "stub-junior", model: undefined, task: "Implement plan-v1" },
        { backend: "stub-senior", model: "pro-1", task: "Implement plan-v1" },
      ]);

      // Archived Canvas rejects further control actions
      const store2 = canvasStore();
      try {
        const currentDoc = store2.read(projectId, doc.id);
        store2.patch(projectId, doc.id, {
          action: "archive",
          baseRevision: currentDoc.revision,
        });
      } finally {
        store2.close();
      }
      // Archived Canvas rejects further control actions even without explicit canvas field
      await expect(
        controlWorkflowRun(done2.id, { action: "stop", canvas: { id: doc.id, blockId: "run" } }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(controlWorkflowRun(done2.id, { action: "stop" })).rejects.toMatchObject({
        status: 409,
      });
    } finally {
      unregisterAgentBackend("stub-junior");
      unregisterAgentBackend("stub-senior");
    }
  });
});
