import { z } from "zod";
import type { WorkflowAgentFailure, WorkflowDefinition, WorkflowSlotId } from "./types.ts";

export type WorkflowOptionSource = "agent" | "chat-role" | "router";

declare module "zod" {
  interface GlobalMeta {
    "x-projector-control"?: "textarea";
    "x-projector-options"?: WorkflowOptionSource;
  }
}

export { z };
export type {
  DecisionAnswer,
  DecisionAnswerFor,
  DecisionBoxAnswer,
  DecisionBoxEdges,
  DecisionBoxQuestion,
  DecisionChoiceAnswer,
  DecisionChoiceQuestion,
  DecisionImageInput,
  DecisionJsonValue,
  DecisionPredicateAnswer,
  DecisionPredicateQuestion,
  DecisionQuestion,
  DecisionQuestions,
  DecisionRefusedAnswer,
  DecisionScoreAnswer,
  DecisionScoreQuestion,
  DecisionState,
} from "./decisions.ts";
export type { WorkflowLaunchField, WorkflowLaunchForm } from "./launch-form.ts";
export type { WorkflowMessagePart } from "./message.ts";
export type {
  WorkflowAgentFailure,
  WorkflowAgentFailureClass,
  WorkflowAgentOptions,
  WorkflowAgentPermissionDecision,
  WorkflowAgentPermissionRequest,
  WorkflowAgentQuestionAnswer,
  WorkflowAgentQuestionItem,
  WorkflowAgentQuestionRequest,
  WorkflowAgentResult,
  WorkflowAgentRetryOptions,
  WorkflowAskOptions,
  WorkflowCallOptions,
  WorkflowContext,
  WorkflowDagNode,
  WorkflowDagOptions,
  WorkflowDecideOptions,
  WorkflowDecideResult,
  WorkflowDefinition,
  WorkflowFsApi,
  WorkflowGitApi,
  WorkflowGitCommitEntry,
  WorkflowGitStatusEntry,
  WorkflowLlmOptions,
  WorkflowLlmResult,
  WorkflowLoopOptions,
  WorkflowLoopResult,
  WorkflowLoopStepResult,
  WorkflowQuestionOption,
  WorkflowSchema,
  WorkflowShellOptions,
  WorkflowShellResult,
  WorkflowSlotId,
  WorkflowStepOptions,
  WorkflowStepUsage,
  WorkflowThinkingLevel,
} from "./types.ts";

export const BUILTIN_COMMIT_MESSAGE_WORKFLOW_ID = "builtin/commit-message";
export const BUILTIN_REVIEW_DIFF_WORKFLOW_ID = "builtin/review";

export interface WorkflowSlotSpec {
  id: WorkflowSlotId;
  title: string;
  description: string;
  builtinWorkflowId?: string;
}

export const WORKFLOW_SLOTS: readonly WorkflowSlotSpec[] = [
  {
    id: "git.mergeWorktree",
    title: "Слияние рабочей копии",
    description:
      "Подготавливает результат слияния, разрешает конфликты и проверяет изменения перед принятием.",
    builtinWorkflowId: "builtin/merge-worktree",
  },
  {
    id: "git.commitMessage",
    title: "Сообщение коммита",
    description: "Генерирует черновик сообщения коммита по изменениям и истории Git.",
    builtinWorkflowId: BUILTIN_COMMIT_MESSAGE_WORKFLOW_ID,
  },
  {
    id: "review.diff",
    title: "Ревью изменений",
    description: "Анализирует текущие изменения проекта и формирует замечания.",
    builtinWorkflowId: BUILTIN_REVIEW_DIFF_WORKFLOW_ID,
  },
  {
    id: "agent.judge",
    title: "Оценка риска действия",
    description: "Проверяет безопасность действия агента перед подтверждением.",
  },
  {
    id: "pr.description",
    title: "Описание PR / MR",
    description: "Собирает заголовок и описание Pull Request по коммитам и diff.",
  },
];

const SLOT_IDS = new Set<string>(WORKFLOW_SLOTS.map((slot) => slot.id));
const WORKFLOW_ID_PATTERN = /^[a-z0-9][a-z0-9._/-]{0,119}$/;

export function isWorkflowSlotId(value: unknown): value is WorkflowSlotId {
  return typeof value === "string" && SLOT_IDS.has(value);
}

export function isValidWorkflowId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    WORKFLOW_ID_PATTERN.test(value) &&
    !value.includes("..") &&
    !value.endsWith("/")
  );
}

export class WorkflowAgentError extends Error {
  readonly jobId: string;
  readonly sessionId?: string;
  readonly status: string;
  readonly failure?: WorkflowAgentFailure;
  readonly attempts: number;

  constructor(
    message: string,
    details: {
      jobId: string;
      sessionId?: string;
      status: string;
      failure?: WorkflowAgentFailure;
      attempts?: number;
    },
  ) {
    super(message);
    this.name = "WorkflowAgentError";
    this.jobId = details.jobId;
    this.sessionId = details.sessionId;
    this.status = details.status;
    this.failure = details.failure;
    this.attempts = details.attempts ?? 1;
  }
}

export function defineWorkflow<TInput = unknown, TOutput = unknown>(
  definition: WorkflowDefinition<TInput, TOutput>,
): WorkflowDefinition<TInput, TOutput> {
  if (!isValidWorkflowId(definition.id)) {
    throw new Error(
      `Некорректный id workflow "${String(definition.id)}": допустимы строчные латинские буквы, цифры, ".", "_", "-" и "/".`,
    );
  }
  if (!definition.title || !definition.title.trim()) {
    throw new Error(`У workflow "${definition.id}" должно быть непустое название (title).`);
  }
  if (definition.slot !== undefined && !isWorkflowSlotId(definition.slot)) {
    throw new Error(`Неизвестный слот workflow: "${String(definition.slot)}".`);
  }
  if (typeof definition.run !== "function") {
    throw new Error(`У workflow "${definition.id}" должна быть функция run(ctx, input).`);
  }
  return definition;
}
