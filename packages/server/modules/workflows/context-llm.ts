import {
  referencedMessageParts,
  sanitizeMessageParts,
  type MessagePart,
} from "@ai-projector/core/modules/agent-message/index.ts";
import type {
  WorkflowLlmOptions,
  WorkflowLlmResult,
  WorkflowStepExecutorOverride,
  WorkflowStepRecord,
  WorkflowStepUsage,
} from "@ai-projector/core/modules/workflows/index.ts";
import { readAttachment } from "../agent/index.ts";
import { readAgentRole } from "../agent-roles/index.ts";
import { resolveOptionalRoute } from "../agent-routers/index.ts";
import { generateProviderText, quietChatModel } from "../providers/index.ts";
import { recordTaskSpend } from "../spend/index.ts";
import { applyExecutorOverride, mergeWorkflowSelection } from "./selection.ts";

export interface LlmStepEnv {
  workflowId: string;
  signal: AbortSignal;
  runParts?: () => readonly MessagePart[] | undefined;
  stepOverrides?(): Record<string, WorkflowStepExecutorOverride> | undefined;
  onStepUpdate(stepId: string, patch: Partial<WorkflowStepRecord>): void;
}

export async function executeLlmStep(
  env: LlmStepEnv,
  stepId: string,
  rawOptions: WorkflowLlmOptions,
): Promise<WorkflowLlmResult> {
  const options = applyExecutorOverride(rawOptions, env.stepOverrides?.()?.[stepId]);
  const role = options.role ? await readAgentRole(options.role) : undefined;
  const effectiveParts = referencedMessageParts(
    options.prompt,
    env.runParts?.(),
    sanitizeMessageParts(options.parts),
  );
  const routed = role?.routerId
    ? await resolveOptionalRoute(role.routerId, {
        message: options.prompt,
        ...(effectiveParts?.length ? { parts: effectiveParts } : {}),
        roleId: role.id,
        allowedBackends: ["projector"],
      })
    : undefined;
  const selection = mergeWorkflowSelection(
    "projector",
    routed?.selection ?? role?.selection,
    options,
  );
  const quiet = await quietChatModel(selection, options.preferDefaultModel ?? true, {
    thinking: options.thinking,
    thinkingBudget: options.thinkingBudget,
  });
  const imageParts = (effectiveParts ?? []).filter((part) => part.type === "image");
  const loadedImages = (
    await Promise.all(imageParts.map((part) => readAttachment(part.id)))
  ).filter((item): item is NonNullable<typeof item> => item !== null);
  const result = await generateProviderText({
    model: quiet.model,
    system: options.system ?? role?.prompt,
    ...(loadedImages.length
      ? {
          messages: [
            {
              role: "user" as const,
              content: [
                { type: "text" as const, text: options.prompt },
                ...loadedImages.map((file) => ({
                  type: "image" as const,
                  image: file.content,
                  mediaType: file.mime,
                })),
              ],
            },
          ],
        }
      : { prompt: options.prompt }),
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
