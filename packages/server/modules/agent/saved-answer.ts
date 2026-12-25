import {
  applyAnswerEvent,
  settleAnswerTasks,
  type AnswerContent,
  type AnswerEvent,
} from "@ai-projector/core/modules/agent-answer/index.ts";
import type { AgentFailure } from "@ai-projector/core/modules/agent-failure/index.ts";
import { continuationRevision } from "./history-store.ts";
import { readAgentHistory, readStoredHistory, writeHistory } from "./history.ts";

interface Answer extends AnswerContent {
  session?: { backend: string; id: string };
  failure?: string;
  failureInfo?: AgentFailure;
  worktree?: unknown;
  tail?: string;
  context?: unknown;
  usage?: unknown;
}

/** Fold the same durable events as the page, even when no viewer remains. */
export function collectAnswer(backend: string, prior: AnswerContent[] = []) {
  const answer: Answer = { text: "", tools: [], parts: [] };
  return {
    answer,
    observe(event: string, data: unknown) {
      const body = (data ?? {}) as Record<string, unknown>;
      switch (event) {
        case "session":
          if (typeof body.id === "string") answer.session = { backend, id: body.id };
          break;
        case "error":
          answer.failure = typeof body.error === "string" ? body.error : "Ошибка агента";
          answer.failureInfo = body.failure as AgentFailure | undefined;
          break;
        case "worktree":
        case "context":
        case "usage":
          answer[event] = data;
          break;
        case "checkpoint":
          if (typeof body.tail === "string") answer.tail = body.tail;
          break;
        default:
          applyAnswerEvent(answer, prior, { event, data } as AnswerEvent);
      }
    },
    finish() {
      const at = Date.now();
      settleAnswerTasks([answer], at);
      for (const tool of answer.tools)
        if (tool.status === "running") {
          tool.status = "error";
          tool.detail = "Выполнение прервано";
          tool.endedAt = at;
          delete tool.output;
        }
      return { ...answer, parts: answer.parts ?? [] };
    },
  };
}

export function committedAnswer(chat: string, assistantId: string) {
  return { assistantId, revision: continuationRevision(chat) };
}

/** Finish only the placeholder saved by this request's page. Never recreate a deleted turn. */
export async function savePageAnswer(
  chat: string,
  assistantId: string,
  answer: Answer,
  { bumpRevision = true }: { bumpRevision?: boolean } = {},
) {
  const turns = readStoredHistory(chat) ?? (await readAgentHistory(chat));
  const turn = turns.find((item) => item.id === assistantId && item.role === "assistant");
  if (!turn) return;
  Object.assign(turn, answer, { run: undefined });
  writeHistory(chat, turns, { continuation: bumpRevision ? "finished" : undefined });
  return bumpRevision ? committedAnswer(chat, assistantId) : undefined;
}
