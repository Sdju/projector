import { expect, test, vi } from "vite-plus/test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const control = vi.hoisted(() => ({
  writes: [],
  fail: null,
  beforeWrite: null,
}));

vi.mock("../modules/workflows/store.ts", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    async writeRunRecord(run) {
      control.writes.push({ id: run.id, status: run.status, rev: run.rev });
      if (control.beforeWrite) await control.beforeWrite(run);
      const failure = control.fail?.(run);
      if (failure) throw failure;
      return actual.writeRunRecord(run);
    },
  };
});

import {
  answerWorkflowRun,
  deleteWorkflowRun,
  listWorkflowRuns,
  readWorkflowRun,
  startWorkflow,
  stopWorkflowRun,
  userWorkflowsDir,
} from "../modules/workflows/index.ts";
import { readRunRecord } from "../modules/workflows/store.ts";

async function withTempEnv(fn) {
  const previousXdg = process.env.XDG_DATA_HOME;
  const xdg = await mkdtemp(join(tmpdir(), "projector-wf-persist-"));
  process.env.XDG_DATA_HOME = xdg;
  control.writes = [];
  control.fail = null;
  control.beforeWrite = null;
  try {
    await fn();
  } finally {
    control.fail = null;
    control.beforeWrite = null;
    if (previousXdg === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previousXdg;
    await rm(xdg, { recursive: true, force: true });
  }
}

async function addWorkflow(fileName, source) {
  await mkdir(userWorkflowsDir(), { recursive: true });
  await writeFile(join(userWorkflowsDir(), `${fileName}.ts`), source);
  return `user/${fileName}`;
}

test("workflow shows an intermediate save failure and recovers on later writes", async () => {
  await withTempEnv(async () => {
    const workflowId = await addWorkflow(
      "persist-recover",
      `export default {
        id: "user/persist-recover",
        title: "Persist recover",
        async run(ctx) {
          const first = await ctx.step("first", () => "one");
          const a = await ctx.ask({ id: "pause-1", prompt: "First pause" });
          const b = await ctx.ask({ id: "pause-2", prompt: "Second pause" });
          return { first, a, b };
        },
      };`,
    );
    control.fail = (record) =>
      record.pending?.stepId === "pause-1" ? new Error("disk full") : undefined;

    const run = await startWorkflow({ workflowId });
    await expect.poll(() => run.pending?.stepId).toBe("pause-1");
    await expect.poll(() => run.saveError).toContain("disk full");
    expect(run.status).toBe("needs-user");
    expect(await readWorkflowRun(run.id)).toMatchObject({
      status: "needs-user",
      saveError: expect.stringContaining("disk full"),
    });
    const storedDuringFailure = await readRunRecord(run.id);
    expect(storedDuringFailure?.status).toBe("needs-user");
    expect(storedDuringFailure?.pending).toBeUndefined();

    await answerWorkflowRun(run.id, "answer-1");
    await expect.poll(() => run.pending?.stepId).toBe("pause-2");
    await expect.poll(async () => (await readRunRecord(run.id))?.pending?.stepId).toBe("pause-2");
    await expect.poll(() => run.saveError).toBeUndefined();
    const recovered = await readRunRecord(run.id);
    expect(recovered).toMatchObject({
      status: "needs-user",
      pending: { stepId: "pause-2" },
    });
    expect(recovered?.steps.find((step) => step.id === "first")?.status).toBe("done");

    await answerWorkflowRun(run.id, "answer-2");
    await expect.poll(() => run.status).toBe("done");
    expect(run.saveError).toBeUndefined();
    expect(await readRunRecord(run.id)).toMatchObject({
      status: "done",
      output: { first: "one", a: "answer-1", b: "answer-2" },
    });
  });
});

test("final workflow save failure is not reported as done and keeps the result accessible", async () => {
  await withTempEnv(async () => {
    const workflowId = await addWorkflow(
      "persist-final",
      `export default {
        id: "user/persist-final",
        title: "Persist final",
        async run(ctx) {
          const value = await ctx.step("compute", () => ({ answer: 42 }));
          return { value };
        },
      };`,
    );
    control.fail = (record) =>
      record.status === "done" ? new Error("read-only filesystem") : undefined;

    const run = await startWorkflow({ workflowId });
    await expect.poll(() => run.status).toBe("error");
    expect(run.error).toContain("Не удалось сохранить");
    expect(run.error).toContain("read-only filesystem");
    expect(run.saveError).toBe(run.error);
    expect(run.output).toEqual({ value: { answer: 42 } });
    expect(run.steps[0]).toMatchObject({
      id: "compute",
      status: "done",
      output: { answer: 42 },
    });

    expect(await readWorkflowRun(run.id)).toMatchObject({
      status: "error",
      output: { value: { answer: 42 } },
      saveError: expect.stringContaining("read-only filesystem"),
    });
    const stored = await readRunRecord(run.id);
    expect(stored?.status).not.toBe("done");
    expect(stored?.output).toBeUndefined();
    expect((await listWorkflowRuns()).find((item) => item.id === run.id)).toMatchObject({
      status: "error",
      saveError: expect.stringContaining("read-only filesystem"),
    });
    expect((await stopWorkflowRun(run.id)).status).toBe("error");

    control.fail = null;
    const resumed = await startWorkflow({ workflowId, resumeFromRunId: run.id });
    await expect.poll(() => resumed.status).toBe("done");
    expect(resumed.steps[0].cached).toBe(true);
    await deleteWorkflowRun(run.id);
    expect(await readWorkflowRun(run.id)).toBeUndefined();
  });
});

test("workflow does not report done while its final write is still pending", async () => {
  await withTempEnv(async () => {
    const workflowId = await addWorkflow(
      "persist-delay",
      `export default {
        id: "user/persist-delay",
        title: "Persist delay",
        async run() {
          return "result";
        },
      };`,
    );
    let reachedFinal;
    const finalStarted = new Promise((resolve) => {
      reachedFinal = resolve;
    });
    let releaseFinal;
    const finalGate = new Promise((resolve) => {
      releaseFinal = resolve;
    });
    control.beforeWrite = async (record) => {
      if (record.status === "done") {
        reachedFinal();
        await finalGate;
      }
    };

    const run = await startWorkflow({ workflowId });
    await finalStarted;
    expect(run.status).toBe("running");
    expect(await readRunRecord(run.id)).toMatchObject({ status: "running" });

    releaseFinal();
    await expect.poll(() => run.status).toBe("done");
    expect(run.saveError).toBeUndefined();
    expect(await readRunRecord(run.id)).toMatchObject({
      status: "done",
      output: "result",
    });
  });
});
