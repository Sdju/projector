import type {
  WorkflowLlmOptions,
  WorkflowLlmResult,
  WorkflowStepRecord,
  WorkflowStepUsage,
} from "@ai-projector/core/modules/workflows/index.ts";
import { readAgentRole } from "../agent-roles/index.ts";
import { generateProviderText, quietChatModel } from "../providers/index.ts";
import { recordTaskSpend } from "../spend/index.ts";
import { mergeWorkflowSelection } from "./context-agent.ts";

export interface LlmStepEnv {
  workflowId: string;
  signal: AbortSignal;
  onStepUpdate(stepId: string, patch: Partial<WorkflowStepRecord>): void;
}

export async function executeLlmStep(
  env: LlmStepEnv,
  stepId: string,
  options: WorkflowLlmOptions,
): Promise<WorkflowLlmResult> {
  const role = options.role ? await readAgentRole(options.role) : undefined;
  const selection = mergeWorkflowSelection("projector", role?.selection, options);
  const quiet = await quietChatModel(selection, options.preferDefaultModel ?? true, {
    thinking: options.thinking,
    thinkingBudget: options.thinkingBudget,
  });
  const result = await generateProviderText({
    model: quiet.model,
    system: options.system ?? role?.prompt,
    prompt: options.prompt,
    maxRetries: 0,
    maxOutputTokens: options.maxOutputTokens,
    temperature: options.temperature,
    abortSignal: env.signal,
  });
  recordTaskSpend(`workflow:${env.workflowId}`, result.usage, quiet.price, {
    provider: quiet.provider,
    model: quiet.name,
  });
  const usage: WorkflowStepUsage = {
    inputTokens: result.usage?.inputTokens,
    outputTokens: result.usage?.outputTokens,
    totalTokens: result.usage?.totalTokens,
    provider: quiet.provider,
    model: quiet.name,
    ...(quiet.thinking ? { thinking: quiet.thinking } : {}),
  };
  env.onStepUpdate(stepId, { usage });
  return {
    text: result.text,
    provider: quiet.provider,
    model: quiet.name,
    ...(quiet.thinking ? { thinking: quiet.thinking } : {}),
    usage,
  };
}
