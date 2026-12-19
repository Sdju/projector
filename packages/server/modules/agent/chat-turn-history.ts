import type {
  AnswerContent,
  AgentToolChip,
} from "@ai-projector/core/modules/agent-answer/index.ts";
import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import type { AgentFailure } from "@ai-projector/core/modules/agent-failure/index.ts";
import { withFileLock } from "../atomic-files/index.ts";
import type { AgentHistoryTurn } from "../providers/index.ts";
import { readAgentHistory, writeAgentHistory } from "./history.ts";

const HISTORY_TURNS = 30;
const HISTORY_TEXT_LIMIT = 20_000;
const TOOL_TEXT_LIMIT = 4_000;

export const clip = (text: string, limit = HISTORY_TEXT_LIMIT) =>
  text.length > limit ? text.slice(0, limit) : text;

export type SavedTool = AgentToolChip;

export interface SavedTurn extends AnswerContent {
  id: string;
  role: "user" | "assistant";
  at?: number;
  session?: { backend: string; id: string };
  detached?: boolean;
  failure?: string;
  failureInfo?: AgentFailure;
  stopped?: boolean;
  auto?: string;
  autoTitle?: string;
}

/** The saved chat as the model needs it: the last turns with their tool results, bounded. */
export function historyFrom(turns: SavedTurn[]): AgentHistoryTurn[] {
  return turns.slice(-HISTORY_TURNS).flatMap((turn): AgentHistoryTurn[] => {
    const tools = turn.tools
      .filter((tool) => !tool.parent && tool.status !== "running")
      .map((tool) => ({
        id: tool.id,
        name: tool.name,
        output: clip(tool.detail, TOOL_TEXT_LIMIT),
        ...(tool.input ? { input: clip(tool.input, TOOL_TEXT_LIMIT) } : {}),
        ...(tool.status === "error" ? { failed: true } : {}),
      }));
    if (!turn.text.trim() && !tools.length) return [];
    return [
      {
        role: turn.role,
        content: clip(turn.text),
        ...(tools.length ? { tools } : {}),
      },
    ];
  });
}

/** The native session the chat continues: the last answer's, unless the chat was cut back. */
export function sessionOf(turns: SavedTurn[], backend: string): string | undefined {
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index]!;
    if (turn.role !== "assistant") continue;
    if (turn.detached) return undefined;
    if (turn.session?.id && (!turn.session.backend || turn.session.backend === backend))
      return turn.session.id;
  }
  return undefined;
}

const chatLockFile = (chat: string) =>
  join(dataDir(), "agent", "chat-turns", `${encodeURIComponent(chat)}.lock`);

export const withChatLock = <T>(chat: string, task: () => Promise<T>): Promise<T> =>
  withFileLock(chatLockFile(chat), task);

/** Marks a headless answer left open by a server restart as interrupted instead of retrying it. */
export async function failInterruptedChatTurn(
  chat: string,
  assistantTurnId: string | undefined,
  message = "Выполнение прервано перезапуском сервера",
): Promise<void> {
  if (!assistantTurnId) return;
  await withChatLock(chat, async () => {
    const saved = (await readAgentHistory(chat)) as unknown as SavedTurn[];
    let changed = false;
    const next = saved.map((turn): SavedTurn => {
      if (turn.id !== assistantTurnId || turn.role !== "assistant" || turn.failure) return turn;
      changed = true;
      return {
        ...turn,
        tools: turn.tools.map((tool) =>
          tool.status === "running"
            ? {
                ...tool,
                status: "error" as const,
                detail: "Выполнение прервано",
                endedAt: Date.now(),
              }
            : tool,
        ),
        failure: message,
        failureInfo: {
          class: "transport_error",
          message,
          code: "server_restart",
          retryable: true,
        },
      };
    });
    if (changed) await writeAgentHistory(chat, next);
  });
}
