import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import type { AgentFailure } from "@ai-projector/core/modules/agent-failure/index.ts";
import { withFileLock } from "../atomic-files/index.ts";
import type { AgentHistoryTurn } from "../providers/index.ts";

const HISTORY_TURNS = 30;
const HISTORY_TEXT_LIMIT = 20_000;
const TOOL_TEXT_LIMIT = 4_000;

export const clip = (text: string, limit = HISTORY_TEXT_LIMIT) =>
  text.length > limit ? text.slice(0, limit) : text;

export interface SavedTool {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  input?: string;
  detail: string;
  parent?: string;
  kind?: string;
  label?: string;
  paths?: string[];
  startedAt?: number;
  endedAt?: number;
}

export type SavedPart = { type: "text" | "thought"; text: string } | { type: "tool"; id: string };

export interface SavedTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  at?: number;
  tools: SavedTool[];
  session?: { backend: string; id: string };
  detached?: boolean;
  failure?: string;
  failureInfo?: AgentFailure;
  stopped?: boolean;
  run?: string;
  tasks?: unknown[];
  parts?: SavedPart[];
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

export function summarize(value: unknown, limit = 1_000): string {
  if (typeof value === "string") return clip(value, limit);
  try {
    return clip(JSON.stringify(value ?? ""), limit);
  } catch {
    return "";
  }
}

const chatLockFile = (chat: string) =>
  join(dataDir(), "agent", "chat-turns", `${encodeURIComponent(chat)}.lock`);

export const withChatLock = <T>(chat: string, task: () => Promise<T>): Promise<T> =>
  withFileLock(chatLockFile(chat), task);
