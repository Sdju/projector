import type {
  WorkflowRun,
  WorkflowStepRecord,
} from "@ai-projector/core/modules/workflows/index.ts";

export interface CanvasRunCapabilities {
  pausing: boolean;
  canPause: boolean;
  canResume: boolean;
  canStop: boolean;
  canRetryStep: boolean;
  canChangeExecutor: boolean;
  retrySteps: WorkflowStepRecord[];
  executorSteps: WorkflowStepRecord[];
  defaultRetryStepId?: string;
  defaultExecutorStepId?: string;
}

function pickDefaultStep(
  steps: WorkflowStepRecord[],
  status: WorkflowRun["status"],
): WorkflowStepRecord | undefined {
  if (!steps.length) return undefined;
  const rev = [...steps].reverse();
  const errored = rev.find((s) => s.status === "error");
  if (errored) return errored;
  if (["running", "queued", "needs-user", "stopped"].includes(status)) {
    return rev.find((s) => s.status === "running" || s.status === "needs-user") ?? steps.at(-1);
  }
  return steps.at(-1);
}

export function canvasRunCapabilities(run: WorkflowRun, archived = false): CanvasRunCapabilities {
  const locked = Boolean(archived || run.taskResolution);
  const active = run.status === "queued" || run.status === "running" || run.status === "needs-user";
  const paused = run.status === "paused";
  const pausing = active && Boolean(run.pauseRequested);
  const executorSteps = run.steps.filter((s) => s.kind === "agent" || s.kind === "llm");
  return {
    pausing,
    canPause: !locked && active && !run.pauseRequested,
    canResume: !locked && (paused || pausing || run.status === "stopped" || run.status === "error"),
    canStop: !archived && (active || paused),
    canRetryStep: !locked && !pausing && run.steps.length > 0,
    canChangeExecutor: !locked && !pausing && executorSteps.length > 0,
    retrySteps: run.steps,
    executorSteps,
    defaultRetryStepId: pickDefaultStep(run.steps, run.status)?.id,
    defaultExecutorStepId: pickDefaultStep(executorSteps, run.status)?.id,
  };
}
