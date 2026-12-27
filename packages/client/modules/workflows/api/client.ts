import type {
  AnswerWorkflowRequest,
  StartWorkflowRequest,
  WorkflowCatalog,
  WorkflowRun,
  WorkflowRunControlRequest,
  WorkflowRunSummary,
  WorkflowSlotId,
} from "@ai-projector/core/modules/workflows/index.ts";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json" },
  });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Ошибка запроса workflows");
  return data;
}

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
    body: JSON.stringify({ workflowId, projectId, input }),
  });
}

export function setWorkflowSlot(
  slot: WorkflowSlotId,
  workflowId: string | null,
): Promise<{ overrides: Partial<Record<WorkflowSlotId, string>> }> {
  return request("/api/workflows/slots", {
    method: "PUT",
    body: JSON.stringify({ slot, workflowId }),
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
    body: JSON.stringify(body),
  });
}

export function setProjectWorkflowsTrust(projectId: string, trusted: boolean): Promise<unknown> {
  return request("/api/workflows/trust", {
    method: "POST",
    body: JSON.stringify({ projectId, trusted }),
  });
}

export async function fetchWorkflowRuns(filter?: {
  projectId?: string;
  workflowId?: string;
}): Promise<WorkflowRunSummary[]> {
  const params = new URLSearchParams();
  if (filter?.projectId) params.set("projectId", filter.projectId);
  if (filter?.workflowId) params.set("workflowId", filter.workflowId);
  const query = params.toString() ? `?${params.toString()}` : "";
  const { runs } = await request<{ runs: WorkflowRunSummary[] }>(`/api/workflows/runs${query}`);
  return runs;
}

export async function fetchWorkflowRun(id: string): Promise<WorkflowRun> {
  const { run } = await request<{ run: WorkflowRun }>(
    `/api/workflows/runs/${encodeURIComponent(id)}`,
  );
  return run;
}

export async function startWorkflowRun(body: StartWorkflowRequest): Promise<WorkflowRun> {
  const { run } = await request<{ run: WorkflowRun }>("/api/workflows/runs", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return run;
}

export async function controlWorkflowRun(
  id: string,
  body: WorkflowRunControlRequest,
): Promise<WorkflowRun> {
  const { run } = await request<{ run: WorkflowRun }>(
    `/api/workflows/runs/${encodeURIComponent(id)}/control`,
    { method: "POST", body: JSON.stringify(body) },
  );
  return run;
}

export function stopWorkflowRun(id: string): Promise<WorkflowRun> {
  return controlWorkflowRun(id, { action: "stop" });
}

export async function answerWorkflowRun(
  id: string,
  value: string,
  rev?: number,
  requestId?: string,
  parts?: AnswerWorkflowRequest["parts"],
): Promise<WorkflowRun> {
  const { run } = await request<{ run: WorkflowRun }>(
    `/api/workflows/runs/${encodeURIComponent(id)}/answer`,
    {
      method: "POST",
      body: JSON.stringify({
        value,
        rev,
        requestId,
        ...(parts?.length ? { parts } : {}),
      }),
    },
  );
  return run;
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
    patch?: string;
    files?: string[];
    truncated?: boolean;
    message?: string;
  }>("/api/workflows/runs/" + encodeURIComponent(run.id) + "/canvas", {
    method: "POST",
    body: JSON.stringify({ ...body, canvasId: run.canvas?.id, blockId: run.canvas?.blockId }),
  });
}

export async function deleteWorkflowRun(id: string): Promise<void> {
  await request(`/api/workflows/runs/${encodeURIComponent(id)}`, { method: "DELETE" });
}
