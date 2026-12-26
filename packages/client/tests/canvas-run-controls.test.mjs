import { shallowRef } from "vue";
import { expect, test, vi } from "vite-plus/test";
import { canvasRunCapabilities } from "../modules/canvas/run-controls.ts";
import { createCanvasScope } from "../modules/canvas/scope.ts";

function makeRun(overrides = {}) {
  return {
    id: "run-1",
    workflowId: "user/demo",
    workflowTitle: "Demo",
    status: "running",
    rev: 1,
    createdAt: 1,
    steps: [
      { id: "plan", label: "Plan", kind: "step", status: "done", startedAt: 1, endedAt: 2 },
      { id: "impl", label: "Impl", kind: "agent", status: "running", startedAt: 2 },
    ],
    ...overrides,
  };
}

test("canvasRunCapabilities reflects available actions across all run states", () => {
  const running = canvasRunCapabilities(makeRun({ status: "running" }));
  expect(running.canPause).toBe(true);
  expect(running.canResume).toBe(false);
  expect(running.canStop).toBe(true);
  expect(running.canRetryStep).toBe(true);
  expect(running.canChangeExecutor).toBe(true);
  expect(running.defaultRetryStepId).toBe("impl");

  const pausing = canvasRunCapabilities(makeRun({ status: "running", pauseRequested: true }));
  expect(pausing.pausing).toBe(true);
  expect(pausing.canPause).toBe(false);
  expect(pausing.canResume).toBe(true);
  expect(pausing.canStop).toBe(true);
  expect(pausing.canRetryStep).toBe(false);
  expect(pausing.canChangeExecutor).toBe(false);

  const paused = canvasRunCapabilities(makeRun({ status: "paused" }));
  expect(paused.canPause).toBe(false);
  expect(paused.canResume).toBe(true);
  expect(paused.canStop).toBe(true);
  expect(paused.canRetryStep).toBe(true);
  expect(paused.canChangeExecutor).toBe(true);

  const stopped = canvasRunCapabilities(makeRun({ status: "stopped" }));
  expect(stopped.canPause).toBe(false);
  expect(stopped.canResume).toBe(true);
  expect(stopped.canStop).toBe(false);
  expect(stopped.canRetryStep).toBe(true);

  const done = canvasRunCapabilities(makeRun({ status: "done" }));
  expect(done.canPause).toBe(false);
  expect(done.canResume).toBe(false);
  expect(done.canStop).toBe(false);
  expect(done.canRetryStep).toBe(true);
  expect(done.canChangeExecutor).toBe(true);

  const settled = canvasRunCapabilities(makeRun({ status: "done", taskResolution: "merge" }));
  expect(settled.canRetryStep).toBe(false);
  expect(settled.canChangeExecutor).toBe(false);

  const archived = canvasRunCapabilities(makeRun({ status: "running" }), true);
  expect(archived.canPause).toBe(false);
  expect(archived.canStop).toBe(false);
  expect(archived.canRetryStep).toBe(false);
});

test("canvas.exec enforces safe/user-activation/confirm/archived policy and routes across child scopes", async () => {
  const registered = new Map();
  const executed = [];
  const commandHost = {
    revision: shallowRef(0),
    createScope: (id) => ({
      id,
      activate: () => {},
      registerCommand: (cmd) => {
        registered.set(cmd.id, cmd);
        return () => registered.delete(cmd.id);
      },
      describe: (cmdId) => {
        const cmd = registered.get(cmdId);
        return cmd
          ? { id: cmd.id, title: cmd.title, enabled: cmd.enabled ? cmd.enabled() : true }
          : undefined;
      },
      executeCommand: async (cmdId, args) => {
        const cmd = registered.get(cmdId);
        if (!cmd) throw new Error("not found");
        return cmd.run(args);
      },
      resolveKeybinding: () => undefined,
      dispose: () => registered.clear(),
    }),
    describeCommand: (_scope, cmdId) => ({ id: cmdId, title: cmdId, enabled: true }),
    executeCommand: async (cmdId, args, options) => {
      executed.push({ cmdId, args, scope: options?.scope });
      return { ok: true, cmdId };
    },
    reportError: () => {},
  };

  let activated = false;
  const confirm = vi.fn(async () => true);
  const doc = shallowRef({
    id: "canvas-42",
    title: "Контроль",
    revision: 1,
    blocks: [],
    runs: { main: "run-1" },
  });

  const scope = createCanvasScope({
    doc,
    projectId: () => "proj-1",
    commandHost,
    isUserActivated: () => activated,
    confirm,
  });

  try {
    expect(scope.canvasApi.projectId).toBe("proj-1");
    expect(scope.canvasApi.runs).toEqual({ main: "run-1" });
    expect(Object.isFrozen(scope.canvasApi.runs)).toBe(true);

    // Read-only command works without user activation and routes to editor:proj-1
    await scope.canvasApi.exec("ide.workflows.list");
    expect(executed.at(-1)).toEqual({
      cmdId: "ide.workflows.list",
      args: undefined,
      scope: "editor:proj-1",
    });

    // Mutating command without user activation is rejected
    await expect(scope.canvasApi.exec("ide.workflow.stop", { runId: "run-1" })).rejects.toThrow(
      /действию пользователя/i,
    );

    // Direct Canvas/Workflow mutating command succeeds with user activation without confirm
    activated = true;
    await scope.canvasApi.exec("ide.workflow.stop", { runId: "run-1" });
    expect(confirm).not.toHaveBeenCalled();

    // Child scope routing prefers enabled scope and filters by blockId / runId
    const childCalls = [];
    const makeChild = (label, enabled) => ({
      id: `child-${label}`,
      activate: () => {},
      registerCommand: () => () => {},
      describe: (cmdId) =>
        cmdId === "ide.canvas.workflow.pause" ? { id: cmdId, title: label, enabled } : undefined,
      executeCommand: async (cmdId, args) => {
        childCalls.push({ label, cmdId, args });
        return label;
      },
      resolveKeybinding: () => undefined,
      dispose: () => {},
    });
    const unregA = scope.registerChildScope(makeChild("block-a", false), {
      blockId: () => "a",
      runId: () => "run-a",
    });
    const unregB = scope.registerChildScope(makeChild("block-b", true), {
      blockId: () => "b",
      runId: () => "run-b",
    });
    expect(await scope.canvasApi.exec("ide.canvas.workflow.pause")).toBe("block-b");
    expect(
      await scope.canvasApi.exec("ide.canvas.workflow.pause", { blockId: "a", runId: "run-a" }),
    ).toBe("block-a");
    unregA();
    unregB();

    // Non-Canvas and destructive workflow commands require confirmation
    await scope.canvasApi.exec("ide.git.push");
    await scope.canvasApi.exec("ide.workflow.delete", { runId: "run-1" });
    expect(confirm).toHaveBeenCalledTimes(2);

    // Archived document blocks mutating commands
    doc.value = { ...doc.value, archived: true };
    await expect(scope.canvasApi.exec("ide.workflow.stop", { runId: "run-1" })).rejects.toThrow(
      /Архивный/i,
    );
  } finally {
    scope.stop();
  }
});
