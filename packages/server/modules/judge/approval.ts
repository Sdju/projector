import {
  judgeAllows,
  type JudgeDecision,
  type JudgeSettings,
  type JudgeVerdict,
} from "@ai-projector/core/modules/agent-judge/index.ts";
import { judgeAction, type JudgeAction, type JudgeAssessment } from "./verdict.ts";

/** The part of an approval request the judge reads; the backend may add more. */
export interface JudgeApprovalRequest {
  tool: string;
  input: unknown;
  title?: string;
  detail?: string;
  persistent?: boolean;
  /** Added before the card is shown; the user sees it in the permission prompt. */
  judge?: JudgeVerdict;
}

export type JudgeAnswer = boolean | "always";

export interface JudgedApprovalOptions {
  approve: (request: JudgeApprovalRequest) => Promise<JudgeAnswer>;
  emit: (event: "judge", data: unknown) => void;
  settings: JudgeSettings;
  cwd?: string;
  backend?: string;
  signal?: AbortSignal;
  context?: {
    snapshot(): string | undefined;
    intentRevision(): number;
    permission(request: JudgeApprovalRequest, answer: JudgeAnswer): void;
  };
  /** Tests replace the model call; the real path uses `judgeAction`. */
  judge?: (action: JudgeAction) => Promise<JudgeAssessment>;
}

/** The manual answer as it reads in the work block. */
function manualDecision(answer: JudgeAnswer): JudgeDecision {
  if (answer === false) return "denied";
  return answer === "always" ? "always" : "allowed";
}

/**
 * Wraps the user's approval: the judge explains the action in the card, or lets a low-risk action
 * run and leaves a visible note. A manual choice leaves the same note, so the work block keeps
 * both kinds of decisions. A failed judge never allows anything by itself.
 */
export function createJudgedApproval(options: JudgedApprovalOptions) {
  return async (request: JudgeApprovalRequest): Promise<JudgeAnswer> => {
    const ask = async (card: JudgeApprovalRequest) => {
      const answer = await options.approve(card);
      options.context?.permission(request, answer);
      return answer;
    };
    if (!options.settings.show && !options.settings.auto) return ask(request);
    const judge = options.judge ?? judgeAction;
    const action: JudgeAction = {
      tool: request.tool,
      title: request.title,
      detail: request.detail,
      input: request.input,
      cwd: options.cwd,
      backend: options.backend,
      signal: options.signal,
    };
    const review = async () => {
      const revision = options.context?.intentRevision();
      const context = options.context?.snapshot();
      const assessment = await judge(context ? { ...action, context } : action);
      return { revision, context, assessment };
    };
    let { revision, context, assessment } = await review();
    const intentChanged = () => revision !== options.context?.intentRevision();
    if (
      options.settings.auto &&
      !options.signal?.aborted &&
      (intentChanged() ||
        (context && assessment.conflict === undefined && judgeAllows(options.settings, assessment)))
    ) {
      ({ revision, context, assessment } = await review());
    }
    if (options.signal?.aborted) return false;

    const { conflict, ...verdict } = assessment;
    const allows = judgeAllows(options.settings, verdict);
    let contextReason: string | undefined;
    if (context && conflict)
      contextReason = "Действие противоречит указанию или отказу пользователя.";
    if (allows) {
      if (intentChanged()) contextReason = "Указания пользователя изменились во время проверки.";
      else if (context && conflict === undefined)
        contextReason = "Судья не завершил проверку указаний пользователя.";
    }
    const note = {
      tool: request.tool,
      title: request.title,
      verdict: contextReason
        ? { ...verdict, reason: `${contextReason} ${verdict.reason}` }
        : verdict,
    };
    if (allows && !contextReason) {
      options.emit("judge", { ...note, decision: "auto", at: Date.now() });
      return true;
    }
    const answer = await ask({
      ...request,
      ...(options.settings.show ? { judge: note.verdict } : {}),
    });
    options.emit("judge", { ...note, decision: manualDecision(answer), at: Date.now() });
    return answer;
  };
}
