import { clientAgents } from "../../agents-integration/catalog/index.ts";
import type { AgentRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import { chatTabLabel, roleFromParam, roleParam } from "../../workspace-api/index.ts";

export { chatTabLabel, roleFromParam, roleParam };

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
