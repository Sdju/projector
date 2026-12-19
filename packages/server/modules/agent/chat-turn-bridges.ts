import { resolveJudgeSettings } from "@ai-projector/core/modules/agent-judge/index.ts";
import { createJudgeContext, createJudgedApproval, readJudgeSettings } from "../judge/index.ts";
import type { AgentHistoryTurn } from "../providers/index.ts";
import type { AgentBackendId, AgentEmitter, AgentRunOptions } from "./backend.ts";
import {
  createApprovalBridge,
  createQuestionBridge,
  createSecretBridge,
} from "./command-bridge.ts";
import { readChatJudge } from "./judge-store.ts";

const ANSWER_TIMEOUT_MS = 2 * 60 * 60 * 1000;

export interface HeadlessApprovalBridges {
  observe: (event: string, data: unknown) => void;
  options: Pick<AgentRunOptions, "approve" | "ask" | "secret">;
}

/**
 * Approval, question and secret bridges for a server-started chat turn so open pages can answer
 * requests from the run hub, with Projector Judge observing the same context as a normal chat.
 */
export function createHeadlessApprovalBridges(input: {
  chat: string;
  cwd: string;
  backend: AgentBackendId;
  history: AgentHistoryTurn[];
  signal: AbortSignal;
  emit: AgentEmitter;
}): HeadlessApprovalBridges {
  const { chat, cwd, backend, history, signal, emit } = input;
  const judgeContext = createJudgeContext({ history });
  return {
    observe: (event, data) => judgeContext.observe(event, data),
    options: {
      approve: async (request) => {
        const bridge = createApprovalBridge(
          (name, data) => emit(name, data),
          signal,
          ANSWER_TIMEOUT_MS,
        );
        const approve = createJudgedApproval({
          approve: bridge,
          emit: (event, data) => emit(event, data),
          settings: resolveJudgeSettings(await readJudgeSettings(), readChatJudge(chat)),
          cwd,
          backend,
          signal,
          context: judgeContext,
        });
        try {
          return await approve(request);
        } catch {
          return false;
        }
      },
      ask: async (request) => {
        const bridge = createQuestionBridge(
          (name, data) => emit(name, data),
          signal,
          ANSWER_TIMEOUT_MS,
          judgeContext.answer,
        );
        try {
          return await bridge(request);
        } catch {
          return null;
        }
      },
      secret: async (request) => {
        const bridge = createSecretBridge(
          (name, data) => emit(name, data),
          signal,
          ANSWER_TIMEOUT_MS,
        );
        try {
          return await bridge(request);
        } catch {
          return null;
        }
      },
    },
  };
}
