import type { WorkflowRun, WorkflowRunStatus } from "@ai-projector/core/modules/workflows/index.ts";

export const STALE_WORKFLOW_ERROR = "Запуск прервался при перезапуске сервера";
export const STOPPED_WORKFLOW_ERROR = "Запуск workflow остановлен.";

export function closeOpenWorkflowSteps(
  run: WorkflowRun,
  error: string | undefined,
  now: number,
): void {
  for (const step of run.steps) {
    if (step.status !== "running" && step.status !== "needs-user") continue;
    step.status = "error";
    step.endedAt = now;
    if (error && !step.error) step.error = error;
  }
}

export function openAgentJobIds(run: WorkflowRun): string[] {
  return run.steps.flatMap((step) =>
    (step.status === "running" || step.status === "needs-user") && step.jobId ? [step.jobId] : [],
  );
}

export function openChildRunIds(run: WorkflowRun): string[] {
  return run.steps.flatMap((step) =>
    (step.status === "running" || step.status === "needs-user") && step.childRunId
      ? [step.childRunId]
      : [],
  );
}

export function finalizeWorkflowRun(
  run: WorkflowRun,
  status: Extract<WorkflowRunStatus, "error" | "stopped">,
  error: string,
  now = Date.now(),
): WorkflowRun {
  closeOpenWorkflowSteps(run, error, now);
  run.status = status;
  run.error = error;
  run.endedAt = now;
  run.pending = undefined;
  delete run.pauseRequested;
  run.rev += 1;
  return run;
}
