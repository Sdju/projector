import type { WorkflowRun, WorkflowRunStatus, WorkflowRunSummary } from "./types.ts";

export function isWorkflowRunFinished(status: WorkflowRunStatus): boolean {
  return status === "done" || status === "error" || status === "stopped";
}

export function summarizeWorkflowRun(run: WorkflowRun): WorkflowRunSummary {
  return {
    id: run.id,
    workflowId: run.workflowId,
    workflowTitle: run.workflowTitle,
    projectId: run.projectId,
    slot: run.slot,
    status: run.status,
    rev: run.rev,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    stepCount: run.steps.length,
    error: run.error,
    saveError: run.saveError,
    pending: run.pending,
    parentRunId: run.parentRunId,
    parentStepId: run.parentStepId,
  };
}
