import type { LaunchMode, ProcessSnapshot } from "../../project/index.ts";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json" },
  });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Ошибка запроса");
  return data;
}

export interface RuntimeResponse {
  runtime: ProcessSnapshot;
  processes?: ProcessSnapshot[];
}

export function startProject(
  id: string,
  commandId?: string,
  mode?: LaunchMode,
): Promise<RuntimeResponse> {
  return request(`/api/projects/${encodeURIComponent(id)}/start`, {
    method: "POST",
    body: JSON.stringify({ commandId, mode }),
  });
}

export function stopProject(id: string, commandId?: string): Promise<RuntimeResponse> {
  return request(`/api/projects/${encodeURIComponent(id)}/stop`, {
    method: "POST",
    body: JSON.stringify({ commandId }),
  });
}

export function openProject(
  id: string,
  mode: LaunchMode,
  commandId?: string,
): Promise<{ url: string }> {
  return request(`/api/projects/${encodeURIComponent(id)}/open`, {
    method: "POST",
    body: JSON.stringify({ mode, commandId }),
  });
}
