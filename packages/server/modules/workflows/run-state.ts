import type { WorkflowRun } from "@ai-projector/core/modules/workflows/index.ts";
import { broadcastEvent } from "../events/index.ts";
import { hotState } from "../hot-state/index.ts";
import { STOPPED_WORKFLOW_ERROR } from "./finalize.ts";

export interface ActiveWorkflowRun {
  run: WorkflowRun;
  controller: AbortController;
  done: Promise<WorkflowRun>;
  pauseWaiters: Set<() => void>;
  persist: () => void;
  pendingAnswer?: {
    request?: { jobId: string; id: string; answer?: string };
    resolve: (value: string) => void;
    reject: (error: Error) => void;
  };
}

interface GlobalWorkflowState {
  active: Map<string, ActiveWorkflowRun>;
  /** Finished runs whose final record could not be written; kept for in-memory access. */
  retained?: Map<string, WorkflowRun>;
  broadcastTimer?: ReturnType<typeof setTimeout>;
}

export const workflowRunState = hotState<GlobalWorkflowState>("projectorWorkflowRuns", () => ({
  active: new Map<string, ActiveWorkflowRun>(),
  retained: new Map<string, WorkflowRun>(),
}));

export function scheduleWorkflowBroadcast(): void {
  if (workflowRunState.broadcastTimer) return;
  workflowRunState.broadcastTimer = setTimeout(() => {
    workflowRunState.broadcastTimer = undefined;
    broadcastEvent("workflows-changed", { at: Date.now() });
  }, 150);
}

export function isLiveWorkflowRun(id: string): boolean {
  return workflowRunState.active.has(id);
}

export function retainWorkflowRun(run: WorkflowRun): void {
  if (!workflowRunState.retained) workflowRunState.retained = new Map();
  workflowRunState.retained.set(run.id, run);
}

export function readRetainedWorkflowRun(id: string): WorkflowRun | undefined {
  return workflowRunState.retained?.get(id);
}

export function removeRetainedWorkflowRun(id: string): WorkflowRun | undefined {
  const run = workflowRunState.retained?.get(id);
  workflowRunState.retained?.delete(id);
  return run;
}

export function listRetainedWorkflowRuns(): WorkflowRun[] {
  return [...(workflowRunState.retained?.values() ?? [])];
}

export async function waitIfRunPaused(entry: ActiveWorkflowRun): Promise<void> {
  entry.controller.signal.throwIfAborted();
  if (!entry.run.pauseRequested && entry.run.status !== "paused") return;
  if (entry.run.status !== "paused") {
    entry.run.status = "paused";
    delete entry.run.pauseRequested;
    entry.persist();
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      entry.pauseWaiters.delete(resume);
      reject(new Error(STOPPED_WORKFLOW_ERROR));
    };
    const resume = () => {
      entry.controller.signal.removeEventListener("abort", onAbort);
      entry.pauseWaiters.delete(resume);
      resolve();
    };
    entry.pauseWaiters.add(resume);
    entry.controller.signal.addEventListener("abort", onAbort, { once: true });
  });
}
