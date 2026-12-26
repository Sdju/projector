import {
  isWorkflowRunFinished,
  type WorkflowRun,
  type WorkflowRunStatus,
} from "@ai-projector/core/modules/workflows/index.ts";
import { stopJob } from "../agent/index.ts";
import { broadcastEvent } from "../events/index.ts";
import {
  finalizeWorkflowRun,
  openAgentJobIds,
  openChildRunIds,
  STALE_WORKFLOW_ERROR,
} from "./finalize.ts";
import { isLiveWorkflowRun, workflowRunState } from "./run-state.ts";
import { listRunIds, readRunRecord, writeRunRecord } from "./store.ts";

export { STALE_WORKFLOW_ERROR, STOPPED_WORKFLOW_ERROR } from "./finalize.ts";

export async function persistFinalWorkflowRun(
  run: WorkflowRun,
  status: Extract<WorkflowRunStatus, "error" | "stopped">,
  error: string,
  visited = new Set<string>(),
): Promise<WorkflowRun> {
  visited.add(run.id);
  const jobIds = openAgentJobIds(run);
  const childRunIds = openChildRunIds(run);
  finalizeWorkflowRun(run, status, error);
  await writeRunRecord(run);
  await Promise.all([
    ...jobIds.map((id) => stopJob(id).catch(() => undefined)),
    ...childRunIds.map(async (childId) => {
      if (visited.has(childId)) return;
      const liveChild = workflowRunState.active.get(childId);
      if (liveChild) {
        liveChild.controller.abort();
        await liveChild.done.catch(() => undefined);
        return;
      }
      const storedChild = await readRunRecord(childId);
      if (!storedChild || isWorkflowRunFinished(storedChild.status)) return;
      await persistFinalWorkflowRun(storedChild, status, error, visited);
    }),
  ]);
  broadcastEvent("workflows-changed", { at: Date.now() });
  return run;
}

export async function reconcileStaleWorkflowRuns(): Promise<number> {
  const ids = await listRunIds();
  let count = 0;
  for (const id of ids) {
    if (isLiveWorkflowRun(id)) continue;
    const run = await readRunRecord(id);
    if (
      !run ||
      isWorkflowRunFinished(run.status) ||
      run.status === "paused" ||
      isLiveWorkflowRun(run.id)
    )
      continue;
    const visited = new Set<string>();
    await persistFinalWorkflowRun(run, "error", STALE_WORKFLOW_ERROR, visited);
    count += visited.size;
  }
  return count;
}
