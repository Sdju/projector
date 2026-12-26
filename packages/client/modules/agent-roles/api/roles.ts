import type {
  AgentRole,
  AgentRoleSelection,
  AgentRoleView,
} from "@ai-projector/core/modules/agent-role/index.ts";
import { requestJson, type RequestJsonOptions } from "../../../common/utilities/request-json.ts";

export interface AgentRoleSettings {
  roles: AgentRoleView[];
  file: string;
  created?: AgentRoleView;
}

function call<T>(url: string, options?: RequestJsonOptions): Promise<T> {
  return requestJson<T>(url, { fallbackError: "Роли агентов недоступны", ...options });
}

export function readAgentRoles(): Promise<AgentRoleSettings> {
  return call<AgentRoleSettings>("/api/agent/roles");
}

export function writeServiceRole(
  role: string,
  selection: AgentRoleSelection,
  prompt?: string,
  language?: string,
  routerId?: string,
): Promise<AgentRoleSettings> {
  return call<AgentRoleSettings>(`/api/agent/roles/${encodeURIComponent(role)}`, {
    method: "PUT",
    json: { selection, prompt, language, routerId },
  });
}

export function resetServiceRole(role: string): Promise<AgentRoleSettings> {
  return call<AgentRoleSettings>(`/api/agent/roles/${encodeURIComponent(role)}/reset`, {
    method: "POST",
    json: {},
  });
}

/** What Listener resolves to now: the chosen recognition model or the first available one. */
export interface ListenerState {
  configured: boolean;
  providerId?: string;
  providerName?: string;
  model?: string;
  capability?: "speech.transcribe";
  /** No model is chosen: the first available recognition model will be used. */
  auto?: boolean;
  /** The context the role sends with each recording. */
  context: string;
  language?: string;
}

export function readListenerState(): Promise<ListenerState> {
  return call<ListenerState>("/api/agent/listener");
}

/** A new chat role; the server gives it an id and returns it in `created`. */
export function createChatRole(role: Partial<AgentRole>): Promise<AgentRoleSettings> {
  return call<AgentRoleSettings>("/api/agent/roles", {
    method: "POST",
    json: { role: { ...role, kind: "chat" } },
  });
}

export function writeChatRole(id: string, role: Partial<AgentRole>): Promise<AgentRoleSettings> {
  return call<AgentRoleSettings>(`/api/agent/roles/${encodeURIComponent(id)}`, {
    method: "PUT",
    json: { role: { ...role, kind: "chat" } },
  });
}

export function reorderChatRoles(ids: string[]): Promise<AgentRoleSettings> {
  return call<AgentRoleSettings>("/api/agent/roles/order", {
    method: "PUT",
    json: { ids },
  });
}

export function removeChatRole(id: string): Promise<AgentRoleSettings> {
  return call<AgentRoleSettings>(`/api/agent/roles/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function uploadRoleAvatar(
  base64: string,
  mime: string,
): Promise<{ file: string; url: string }> {
  return call<{ file: string; url: string }>("/api/agent/roles/avatar", {
    method: "POST",
    json: { base64, mime },
  });
}
