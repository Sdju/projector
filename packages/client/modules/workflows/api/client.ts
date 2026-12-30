import { requestJson as request } from "../../../common/utilities/request-json.ts";
export { fetchWorkflowRun } from "../../../common/utilities/workflow-run.ts";
import type {
  AnswerWorkflowRequest,
  StartWorkflowRequest,
  WorkflowCatalog,
  WorkflowRun,
  WorkflowRunControlRequest,
  WorkflowRunSummary,
  WorkflowSlotId,
} from "@ai-projector/core/modules/workflows/index.ts";

export function fetchWorkflowCatalog(projectId?: string): Promise<WorkflowCatalog> {
  const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return request(`/api/workflows${query}`);
}

export function saveWorkflowDefaults(
  workflowId: string,
  projectId: string | undefined,
  input: unknown,
): Promise<unknown> {
  return request("/api/workflows/defaults", {
    method: "PUT",
    json: { workflowId, projectId, input },
  });
}

export function setWorkflowSlot(
  slot: WorkflowSlotId,
  workflowId: string | null,
): Promise<{ overrides: Partial<Record<WorkflowSlotId, string>> }> {
  return request("/api/workflows/slots", {
    method: "PUT",
    json: { slot, workflowId },
  });
}

export function forkWorkflowScript(body: {
  sourceId: string;
  target: "user" | "project";
  projectId?: string;
  fileName?: string;
  newId?: string;
}): Promise<{ filePath: string; workflowId: string }> {
  return request("/api/workflows/fork", {
    method: "POST",
    json: body,
  });
}

export function setProjectWorkflowsTrust(projectId: string, trusted: boolean): Promise<unknown> {
  return request("/api/workflows/trust", {
    method: "POST",
    json: { projectId, trusted },
  });
}

export async function fetchWorkflowRuns(filter?: {
  projectId?: string;
  workflowId?: string;
  activeMerge?: string;
}): Promise<WorkflowRunSummary[]> {
  const params = new URLSearchParams();
  if (filter?.projectId) params.set("projectId", filter.projectId);
  if (filter?.activeMerge) params.set("activeMerge", filter.activeMerge);
  if (filter?.workflowId) params.set("workflowId", filter.workflowId);
  const query = params.toString() ? `?${params.toString()}` : "";
  const { runs } = await request<{ runs: WorkflowRunSummary[] }>(`/api/workflows/runs${query}`);
  return runs;
}

async function postRun(path: string, json: unknown) {
  const { run } = await request<{ run: WorkflowRun }>("/api/workflows/runs" + path, {
    method: "POST",
    json,
  });
  return run;
}

export function startWorkflowRun(body: StartWorkflowRequest) {
  return postRun("", body);
}

export function controlWorkflowRun(id: string, body: WorkflowRunControlRequest) {
  return postRun(`/${encodeURIComponent(id)}/control`, body);
}

export function stopWorkflowRun(id: string): Promise<WorkflowRun> {
  return controlWorkflowRun(id, { action: "stop" });
}

export function answerWorkflowRun(
  id: string,
  value: string,
  rev?: number,
  requestId?: string,
  parts?: AnswerWorkflowRequest["parts"],
): Promise<WorkflowRun> {
  return postRun(`/${encodeURIComponent(id)}/answer`, {
    value,
    rev,
    requestId,
    parts: parts?.length ? parts : undefined,
  });
}

export function canvasRunAction(
  run: WorkflowRun,
  body:
    | {
        action: "answer";
        value: string;
        rev: number;
        requestId?: string;
        parts?: AnswerWorkflowRequest["parts"];
      }
    | { action: "diff" | "merge" | "discard"; worktreeId: string },
) {
  return request<{
    runId?: string;
    patch?: string;
    files?: string[];
    truncated?: boolean;
    message?: string;
  }>("/api/workflows/runs/" + encodeURIComponent(run.id) + "/canvas", {
    method: "POST",
    json: {
      ...body,
      interactive: body.action === "merge" || undefined,
      canvasId: run.canvas?.id,
      blockId: run.canvas?.blockId,
    },
  });
}

export async function deleteWorkflowRun(id: string): Promise<void> {
  await request(`/api/workflows/runs/${encodeURIComponent(id)}`, { method: "DELETE" });
}
