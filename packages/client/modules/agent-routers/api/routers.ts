import type {
  AgentRouteDecision,
  AgentRouter,
} from "@ai-projector/core/modules/agent-router/index.ts";
import { requestJson, type RequestJsonOptions } from "../../../common/utilities/request-json.ts";

export interface AgentRouterSettingsData {
  routers: AgentRouter[];
  file: string;
  created?: AgentRouter;
}

function call<T>(url: string, options?: RequestJsonOptions): Promise<T> {
  return requestJson<T>(url, { fallbackError: "Роутеры недоступны", ...options });
}

export function readAgentRouters(): Promise<AgentRouterSettingsData> {
  return call<AgentRouterSettingsData>("/api/agent/routers");
}

export function createAgentRouterApi(
  router: Partial<AgentRouter>,
): Promise<AgentRouterSettingsData> {
  return call<AgentRouterSettingsData>("/api/agent/routers", {
    method: "POST",
    json: { router },
  });
}

export function writeAgentRouterApi(
  id: string,
  router: Partial<AgentRouter>,
): Promise<AgentRouterSettingsData> {
  return call<AgentRouterSettingsData>(`/api/agent/routers/${encodeURIComponent(id)}`, {
    method: "PUT",
    json: { router },
  });
}

export function removeAgentRouterApi(id: string): Promise<AgentRouterSettingsData> {
  return call<AgentRouterSettingsData>(`/api/agent/routers/${encodeURIComponent(id)}`, {
    method: "DELETE",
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
    json: payload,
  });
}
