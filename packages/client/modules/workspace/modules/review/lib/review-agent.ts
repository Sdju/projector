import {
  isWorkflowRunFinished,
  type WorkflowRun,
} from "@ai-projector/core/modules/workflows/index.ts";
import {
  normalizeReviewDiffOutput,
  type ReviewDiffComment,
  type ReviewDiffStartInput,
} from "@ai-projector/core/modules/workspace/index.ts";
import { fetchWorkflowRun, stopWorkflowRun } from "../../../../workflows/index.ts";
import { startWorkspaceReview } from "../../../../workspace-api/index.ts";

export interface AgentReviewStartOptions extends ReviewDiffStartInput {
  /** Clear existing remarks before importing the new agent review comments. */
  replace?: boolean;
}

export interface AgentReviewSink {
  agentRun: { value: WorkflowRun | null };
  agentSummary: { value: string };
  agentError: { value: string };
  agentRunning: { value: boolean };
  importComments(items: readonly ReviewDiffComment[], options?: { replace?: boolean }): unknown;
}

/** Tracks an active `review.diff` workflow run and imports its comments upon completion. */
export function createAgentReviewTracker(projectId: () => string, sink: () => AgentReviewSink) {
  let trackedRunId: string | undefined;
  let replaceOnFinish = false;
  let appliedRunId: string | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let refreshing = false;

  const stopTracking = () => {
    trackedRunId = undefined;
    if (pollTimer !== undefined) {
      clearInterval(pollTimer);
      pollTimer = undefined;
    }
  };

  const applyRunState = (run: WorkflowRun) => {
    const target = sink();
    target.agentRun.value = run;
    if (!isWorkflowRunFinished(run.status)) return;
    stopTracking();
    if (appliedRunId === run.id) return;
    appliedRunId = run.id;

    if (run.status === "done") {
      const normalized = normalizeReviewDiffOutput(run.output);
      target.importComments(normalized.comments, { replace: replaceOnFinish });
      target.agentSummary.value =
        normalized.summary ||
        (normalized.comments.length
          ? `Агент добавил замечаний: ${normalized.comments.length}.`
          : "Агент не нашёл существенных замечаний.");
      target.agentError.value = "";
    } else if (run.status === "error") {
      target.agentError.value = run.error || "Ошибка выполнения workflow ревью";
    } else if (run.status === "stopped") {
      target.agentError.value = "Ревью агентом остановлено";
    }
  };

  const syncTrackedRun = async () => {
    const runId = trackedRunId;
    if (!runId || refreshing) return;
    refreshing = true;
    try {
      const latest = await fetchWorkflowRun(runId);
      if (trackedRunId === runId) applyRunState(latest);
    } catch {
      // Transient fetch error while workflow is still active; next event/tick retries.
    } finally {
      refreshing = false;
    }
  };

  const onWorkflowEvent = () => {
    if (trackedRunId) void syncTrackedRun();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("projector:workflows-changed", onWorkflowEvent);
    window.addEventListener("projector:events-open", onWorkflowEvent);
  }

  return {
    async start(startOptions: AgentReviewStartOptions = {}): Promise<WorkflowRun | undefined> {
      const target = sink();
      if (target.agentRunning.value) {
        return target.agentRun.value ?? undefined;
      }
      target.agentError.value = "";
      replaceOnFinish = startOptions.replace === true;
      const { replace: _replace, ...apiInput } = startOptions;
      try {
        const response = await startWorkspaceReview(projectId(), apiInput);
        const run = response.run;
        trackedRunId = run.id;
        appliedRunId = undefined;
        applyRunState(run);
        if (!isWorkflowRunFinished(run.status) && pollTimer === undefined) {
          pollTimer = setInterval(() => void syncTrackedRun(), 2000);
        }
        return run;
      } catch (cause) {
        stopTracking();
        target.agentError.value =
          cause instanceof Error ? cause.message : "Не удалось запустить ревью агентом";
        throw cause;
      }
    },
    async stop(): Promise<WorkflowRun | undefined> {
      const current = sink().agentRun.value;
      if (!current || isWorkflowRunFinished(current.status)) return current ?? undefined;
      const stopped = await stopWorkflowRun(current.id);
      applyRunState(stopped);
      return stopped;
    },
    dispose() {
      stopTracking();
      if (typeof window !== "undefined") {
        window.removeEventListener("projector:workflows-changed", onWorkflowEvent);
        window.removeEventListener("projector:events-open", onWorkflowEvent);
      }
    },
  };
}
