import { z } from "zod";
import type { WorkflowDefinition, WorkflowSlotId, WorkflowSlotSpec } from "./types.ts";

export { z };
export type {
  WorkflowAgentOptions,
  WorkflowAgentResult,
  WorkflowAskOptions,
  WorkflowCallOptions,
  WorkflowContext,
  WorkflowDagNode,
  WorkflowDagOptions,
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
  WorkflowSlotSpec,
  WorkflowStepOptions,
  WorkflowStepUsage,
  WorkflowThinkingLevel,
} from "./types.ts";

export const BUILTIN_COMMIT_MESSAGE_WORKFLOW_ID = "builtin/commit-message";

export const WORKFLOW_SLOTS: readonly WorkflowSlotSpec[] = [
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
