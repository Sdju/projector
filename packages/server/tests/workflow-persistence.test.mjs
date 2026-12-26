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
  runWorkflowAndWait,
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

test("resume twice from disk preserves full DAG values and keeps previews bounded", async () => {
  await withTempEnv(async () => {
    const workflowId = await addWorkflow(
      "large",
      `export default {
      id: "user/large", title: "Large",
      async run(ctx) {
        const { report } = await ctx.dag({
          data: { run: () => ({ text: "x".repeat(9000), rows: Array(150).fill(1),
            deep: [[[[[[[[[42]]]]]]]]], optional: undefined }) },
          report: { after: ["data"], run: ({data}) => [data.text.length, data.rows.length,
            data.deep.flat(Infinity)[0], "optional" in data] },
        });
        return report;
      }
    }`,
    );
    let { run } = await runWorkflowAndWait({ workflowId });
    for (let i = 0; i < 2; i++) {
      const stored = await readWorkflowRun(run.id);
      expect(stored).not.toHaveProperty("checkpoints");
      expect(stored.steps[0].output.text.length).toBeLessThan(9000);
      ({ run } = await runWorkflowAndWait({
        workflowId,
        resumeFromRunId: run.id,
        fromStepId: "report",
      }));
      expect(run.steps[0].cached).toBe(true);
      expect(run.steps[1].cached).toBeUndefined();
      expect(run.output).toEqual([9000, 150, 42, true]);
    }
  });
});

test("resume rejects foreign, changed, legacy or incomplete checkpoints before dispatch", async () => {
  await withTempEnv(async () => {
    const source = (name) => `export default { id: "user/${name}", title:"Test", async run(ctx) {
      await ctx.step("first", () => () => 42);
    }}`;
    const workflowId = await addWorkflow("first", source("first"));
    const other = await addWorkflow("other", source("other"));
    const { run } = await runWorkflowAndWait({ workflowId });
    const request = { workflowId, resumeFromRunId: run.id };
    await expect(startWorkflow({ ...request, workflowId: other })).rejects.toMatchObject({
      status: 409,
    });
    await expect(startWorkflow({ ...request, fromStepId: "unknown" })).rejects.toMatchObject({
      status: 400,
    });
    await expect(startWorkflow(request)).rejects.toThrow(/полного результата/);
    await addWorkflow("first", source("first") + "\n// new version");
    await expect(startWorkflow({ ...request, fromStepId: "first" })).rejects.toThrow(/версии/);
    await addWorkflow("first", source("first"));
    const { writeRunRecord } = await import("../modules/workflows/store.ts");
    await writeRunRecord({ ...run });
    expect(await readWorkflowRun(run.id)).toBeDefined();
    await expect(startWorkflow(request)).rejects.toThrow(/версии/);
  });
});

test("retry inside parallel keeps the other branch and recomputes later loop iterations", async () => {
  await withTempEnv(async () => {
    const workflowId = await addWorkflow(
      "nested",
      `export default {
      id: "user/nested", title: "Nested",
      async run(ctx) {
        return ctx.parallel({
          keep: () => ctx.runId,
          repeat: branch => branch.loop({id:"loop", maxIterations:3, initial:0,
            run: (state, iter) => iter.step("next", () => ({next:state+1}))})
        }, {id:"parallel"});
      }
    }`,
    );
    const { run } = await runWorkflowAndWait({ workflowId });
    const prefix = "parallel/repeat/loop/iter-";
    const { run: next } = await runWorkflowAndWait({
      workflowId,
      resumeFromRunId: run.id,
      fromStepId: prefix + "2/next",
    });
    expect(next.output.keep).toBe(run.id);
    expect(
      next.steps
        .filter((step) => step.cached)
        .map((step) => step.id)
        .sort(),
    ).toEqual(["parallel/keep", prefix + "1"]);
    expect(next.output.repeat.value).toBe(3);
  });
});

test("retry of sequential step before DAG invalidates subsequent sequential steps and dependent DAG", async () => {
  await withTempEnv(async () => {
    const workflowId = await addWorkflow(
      "seq-dag",
      `export default {
      id: "user/seq-dag", title: "SeqDag",
      async run(ctx) {
        const a = await ctx.step("a", () => ctx.runId);
        const b = await ctx.step("b", () => a + ":b");
        const { x } = await ctx.dag({ x: { run: () => b + ":x" } }, { after: ["b"] });
        return x;
      }
    }`,
    );
    const { run } = await runWorkflowAndWait({ workflowId });
    const { run: next } = await runWorkflowAndWait({
      workflowId,
      resumeFromRunId: run.id,
      fromStepId: "a",
    });
    expect(next.steps.some((step) => step.cached)).toBe(false);
    expect(next.output).toBe(`${next.id}:b:x`);
  });
});

test("retry of sibling parallel branch ignores non-serializable step inside cached branch", async () => {
  await withTempEnv(async () => {
    const workflowId = await addWorkflow(
      "cached-branch",
      `export default {
      id: "user/cached-branch", title: "CachedBranch",
      async run(ctx) {
        return ctx.parallel({
          keep: async (branch) => {
            const fn = await branch.step("helper", () => () => ctx.runId);
            return fn();
          },
          other: () => ctx.runId,
        }, { id: "parallel" });
      }
    }`,
    );
    const { run } = await runWorkflowAndWait({ workflowId });
    const { run: next } = await runWorkflowAndWait({
      workflowId,
      resumeFromRunId: run.id,
      fromStepId: "parallel/other",
    });
    expect(next.output).toEqual({ keep: run.id, other: next.id });
  });
});

test("step after multi-branch DAG and scoped after stay deterministic on resume", async () => {
  await withTempEnv(async () => {
    const workflowId = await addWorkflow(
      "dag-after",
      `export default {
      id: "user/dag-after", title: "DagAfter",
      async run(ctx) {
        const res = await ctx.dag({
          a: { run: async () => { await new Promise((r) => setTimeout(r, 15)); return ctx.runId; } },
          b: { run: () => ctx.runId },
          c: { after: ["a"], run: ({ a }) => a },
          d: { after: ["b"], run: ({ b }) => b },
        });
        const summary = await ctx.step("summary", () => [res.c, res.d]);
        const scoped = await ctx.parallel({
          work: async (branch) => {
            const first = await branch.step("first", () => ctx.runId);
            const { leaf } = await branch.dag({ leaf: { run: () => first } }, { after: ["first"] });
            return leaf;
          },
        }, { id: "p" });
        return { summary, scoped };
      }
    }`,
    );
    const { run } = await runWorkflowAndWait({ workflowId });
    const { run: next } = await runWorkflowAndWait({
      workflowId,
      resumeFromRunId: run.id,
      fromStepId: "b",
    });
    expect(next.output.summary).toEqual([run.id, next.id]);
    const { run: scopedNext } = await runWorkflowAndWait({
      workflowId,
      resumeFromRunId: run.id,
      fromStepId: "p/work/first",
    });
    expect(scopedNext.steps.find((step) => step.id === "summary")?.cached).toBe(true);
    expect(scopedNext.output.scoped.work).toBe(scopedNext.id);
  });
});
