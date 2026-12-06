import type {
  AgentRouteDecision,
  AgentRouter,
} from "@ai-projector/core/modules/agent-router/index.ts";

export interface AgentRouterSettingsData {
  routers: AgentRouter[];
  file: string;
  created?: AgentRouter;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Роутеры недоступны");
  return data as T;
}

export function readAgentRouters(): Promise<AgentRouterSettingsData> {
  return call<AgentRouterSettingsData>("/api/agent/routers");
}

export function createAgentRouterApi(
  router: Partial<AgentRouter>,
): Promise<AgentRouterSettingsData> {
  return call<AgentRouterSettingsData>("/api/agent/routers", {
    method: "POST",
    body: JSON.stringify({ router }),
  });
}

export function writeAgentRouterApi(
  id: string,
  router: Partial<AgentRouter>,
): Promise<AgentRouterSettingsData> {
  return call<AgentRouterSettingsData>(`/api/agent/routers/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify({ router }),
  });
}

export function removeAgentRouterApi(id: string): Promise<AgentRouterSettingsData> {
  return call<AgentRouterSettingsData>(`/api/agent/routers/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function resetAgentRouterApi(id: string): Promise<AgentRouterSettingsData> {
  return call<AgentRouterSettingsData>(`/api/agent/routers/${encodeURIComponent(id)}/reset`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function previewAgentRouterApi(payload: {
  router?: Partial<AgentRouter>;
  id?: string;
  message: string;
  hasImages?: boolean;
  fileCount?: number;
  roleId?: string;
  projectId?: string;
}): Promise<{ decision: AgentRouteDecision }> {
  const url = payload.id
    ? `/api/agent/routers/${encodeURIComponent(payload.id)}/preview`
    : "/api/agent/routers/preview";
  return call<{ decision: AgentRouteDecision }>(url, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
