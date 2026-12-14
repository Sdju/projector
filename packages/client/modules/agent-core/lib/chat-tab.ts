import { clientAgents } from "../../agents-integration/catalog/index.ts";
import {
  normalizeRoleSnapshot,
  roleDisplayName,
  type AgentRoleSnapshot,
} from "@ai-projector/core/modules/agent-role/index.ts";

/** A tab parameter is a string; the snapshot travels as JSON and is parsed by the view. */
export function roleParam(role: AgentRoleSnapshot): string {
  return JSON.stringify(role);
}

export function roleFromParam(value: unknown): AgentRoleSnapshot | undefined {
  if (typeof value !== "string") return undefined;
  try {
    return normalizeRoleSnapshot(JSON.parse(value));
  } catch {
    return undefined;
  }
}

/**
 * Strip label of a chat tab: a pinned title (fork, history) wins; otherwise the role name so a
 * new role chat does not flash the agent label before `onTitle` runs.
 */
export function chatTabLabel(params: { title?: string; role?: string }, fallback: string): string {
  const pinned = params.title?.trim();
  if (pinned) return pinned;
  const role = roleFromParam(params.role);
  return role ? roleDisplayName(role) : fallback;
}

/** The command and arguments that show the tab of the chat with this key, if the chat has one. */
export function chatTabCommand(
  projectId: string,
  chat: string,
  title?: string,
  role?: AgentRoleSnapshot,
  savedBackend?: string,
):
  | { command: string; args: { chatId: string; backend?: string; title?: string; role?: string } }
  | undefined {
  for (const agent of clientAgents()) {
    const tab = agent.builtin ? "agent" : agent.program;
    const prefix = `${agent.backend}:${projectId}:`;
    if (chat.startsWith(prefix) && chat.length > prefix.length)
      return {
        command: `ide.workbench.${tab}.open`,
        args: {
          chatId: chat.slice(prefix.length),
          ...(title ? { title } : {}),
          ...(role ? { role: roleParam(role) } : {}),
        },
      };
  }
  const marker = `:${projectId}:`;
  const split = chat.lastIndexOf(marker);
  const backend = savedBackend ?? (split > 0 ? chat.slice(0, split) : undefined);
  const prefix = `${backend}${marker}`;
  if (backend && chat.startsWith(prefix) && chat.length > prefix.length)
    return {
      command: "ide.workbench.agent.open",
      args: {
        chatId: chat.slice(prefix.length),
        backend,
        ...(title ? { title } : {}),
        ...(role ? { role: roleParam(role) } : {}),
      },
    };
  // The project's own conversation (key = project) is the tab without a chat id.
  return undefined;
}
