import type { WorkflowRun } from "@ai-projector/core/modules/workflows/index.ts";
import { broadcastEvent } from "../events/index.ts";
import { hotState } from "../hot-state/index.ts";

export interface ActiveWorkflowRun {
  run: WorkflowRun;
  controller: AbortController;
  done: Promise<WorkflowRun>;
  pendingAnswer?: {
    request?: { jobId: string; id: string; answer?: string };
    resolve: (value: string) => void;
    reject: (error: Error) => void;
  };
}

interface GlobalWorkflowState {
  active: Map<string, ActiveWorkflowRun>;
  broadcastTimer?: ReturnType<typeof setTimeout>;
}

export const workflowRunState = hotState<GlobalWorkflowState>("projectorWorkflowRuns", () => ({
  active: new Map<string, ActiveWorkflowRun>(),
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
