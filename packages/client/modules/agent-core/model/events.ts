import type { AnswerEvent } from "@ai-projector/core/modules/agent-answer/index.ts";
import type { JudgeVerdict } from "@ai-projector/core/modules/agent-judge/index.ts";
import type { AgentFailure } from "@ai-projector/core/modules/agent-failure/index.ts";
import type { Project } from "../../project/index.ts";

import type {
  AgentCommand,
  AgentCommandRequest,
  AgentContext,
  AgentControl,
  AgentQuestionRequest,
  AgentSecretRequest,
  AgentSessionRef,
  AgentUsage,
} from "./types.ts";

export type AgentEvent =
  | AnswerEvent
  | { event: "history-committed"; data: { revision: number; assistantId: string } }
  | { event: "command-request"; data: AgentCommandRequest }
  | {
      event: "permission-request";
      data: {
        id: string;
        tool: string;
        input: unknown;
        title?: string;
        detail?: string;
        persistent?: boolean;
        judge?: JudgeVerdict;
      };
    }
  | { event: "question-request"; data: AgentQuestionRequest }
  | { event: "secret-request"; data: AgentSecretRequest }
  | { event: "run"; data: { id: string } }
  | { event: "checkpoint"; data: { tail: string } }
  | { event: "worktree"; data: { id: string; branch: string } }
  | { event: "session"; data: AgentSessionRef }
  | { event: "commands"; data: { commands: AgentCommand[] } }
  | { event: "context"; data: AgentContext }
  | { event: "usage"; data: AgentUsage }
  | { event: "controls"; data: { controls: AgentControl[] } }
  | {
      event: "status";
      data: {
        phase: string;
        backend?: string;
        provider?: string;
        model?: string;
        attempt?: number;
        delay?: number;
        router?: string;
        candidate?: string;
        reason?: string;
      };
    }
  | { event: "project"; data: Project }
  | { event: "error"; data: { error: string; failure?: AgentFailure } };

export function statusPhaseText(data: Extract<AgentEvent, { event: "status" }>["data"]): string {
  if (data.phase === "fallback" && !data.candidate) return `запасная модель · ${data.model}`;
  if (data.router || data.candidate) {
    return [
      data.router ? `Роутер ${data.router}` : "Роутер",
      data.provider,
      data.model,
      data.candidate,
      data.reason,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (data.model) return `${data.provider ?? "qwen"} · ${data.model}`;
  if (data.phase === "compacting") return "сжимаю историю";
  if (data.phase === "retrying") return `провайдер не ответил, повтор ${data.attempt}`;
  if (data.phase === "background") return "ждёт фоновых агентов";
  return "думает";
}
