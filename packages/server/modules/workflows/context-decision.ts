import type {
  DecisionQuestions,
  WorkflowDecideOptions,
  WorkflowDecideResult,
  WorkflowStepRecord,
  WorkflowStepUsage,
} from "@ai-projector/core/modules/workflows/index.ts";
import { decide } from "../decisions/index.ts";

export interface DecisionStepEnv {
  workflowId: string;
  signal: AbortSignal;
  onStepUpdate(stepId: string, patch: Partial<WorkflowStepRecord>): void;
}

export function decisionStepMeta<Q extends DecisionQuestions>(options: WorkflowDecideOptions<Q>) {
  const questionIds = Object.keys(options.questions);
  const label =
    options.label ??
    (questionIds.length === 1 ? `Решение (${questionIds[0]})` : `Решение (${questionIds.length})`);
  return {
    label,
    input: {
      role: options.role,
      provider: options.provider,
      model: options.model,
      questions: questionIds,
      requireNative: options.requireNative,
    },
  };
}

export async function executeDecisionStep<Q extends DecisionQuestions>(
  env: DecisionStepEnv,
  stepId: string,
  options: WorkflowDecideOptions<Q>,
): Promise<WorkflowDecideResult<Q>> {
  const result = await decide({
    scope: `workflow:${env.workflowId}`,
    role: options.role,
    provider: options.provider,
    model: options.model,
    selection: options.selection,
    state: options.state,
    images: options.images,
    questions: options.questions,
    requireNative: options.requireNative,
    cache: options.cache,
    timeoutMs: options.timeoutMs,
    signal: env.signal,
  });

  const usage: WorkflowStepUsage = {
    ...(result.usage.inputTokens !== undefined ? { inputTokens: result.usage.inputTokens } : {}),
    ...(result.usage.outputTokens !== undefined ? { outputTokens: result.usage.outputTokens } : {}),
    ...(result.usage.totalTokens !== undefined ? { totalTokens: result.usage.totalTokens } : {}),
    ...(result.usage.costUsd !== undefined ? { costUsd: result.usage.costUsd } : {}),
    provider: result.provider,
    model: result.model,
  };
  env.onStepUpdate(stepId, { usage });

  return {
    answers: result.answers,
    provider: result.provider,
    model: result.model,
    native: result.native,
    cachedQuestions: result.cachedQuestions,
    usage,
  };
}
