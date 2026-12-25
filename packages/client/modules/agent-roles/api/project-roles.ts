import type {
  AgentProjectRoleState,
  AgentRole,
} from "@ai-projector/core/modules/agent-role/index.ts";
import { requestJson, type RequestJsonOptions } from "../../../common/utilities/request-json.ts";

function call<T>(url: string, options?: RequestJsonOptions): Promise<T> {
  return requestJson<T>(url, { fallbackError: "Роли проекта недоступны", ...options });
}

export function readProjectRoles(projectId: string): Promise<AgentProjectRoleState> {
  return call<AgentProjectRoleState>(
    `/api/agent/project-roles?projectId=${encodeURIComponent(projectId)}`,
  );
}

export function createProjectRole(
  projectId: string,
  role: Partial<AgentRole>,
): Promise<AgentProjectRoleState> {
  return call<AgentProjectRoleState>("/api/agent/project-roles", {
    method: "POST",
    json: { projectId, role: { ...role, kind: "chat" } },
  });
}

export function writeProjectRole(
  projectId: string,
  id: string,
  role: Partial<AgentRole>,
): Promise<AgentProjectRoleState> {
  return call<AgentProjectRoleState>(`/api/agent/project-roles/${encodeURIComponent(id)}`, {
    method: "PUT",
    json: { projectId, role: { ...role, kind: "chat" } },
  });
}

export function reorderProjectRoles(
  projectId: string,
  ids: string[],
): Promise<AgentProjectRoleState> {
  return call<AgentProjectRoleState>("/api/agent/project-roles/order", {
    method: "PUT",
    json: { projectId, ids },
  });
}

export function removeProjectRole(projectId: string, id: string): Promise<AgentProjectRoleState> {
  return call<AgentProjectRoleState>(
    `/api/agent/project-roles/${encodeURIComponent(id)}?projectId=${encodeURIComponent(projectId)}`,
    { method: "DELETE" },
  );
}

export function setProjectRoleTrust(
  projectId: string,
  trusted: boolean,
): Promise<AgentProjectRoleState> {
  return call<AgentProjectRoleState>("/api/agent/project-roles/trust", {
    method: "PUT",
    json: { projectId, trusted },
  });
}
