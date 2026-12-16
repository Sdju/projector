import { streamText, type ModelMessage, type StepResult, type ToolSet } from "ai";
import type { AgentFailure } from "@ai-projector/core/modules/agent-failure/index.ts";
import { failureFromError, type AgentRunOptions } from "../../../../agent/index.ts";
import {
  chatProviderOptions,
  thinkingBody,
  type ProjectorChatModel,
  type ResolvedOpenAIProvider,
} from "../../../../providers/index.ts";
import type { createTurnInput } from "./projector-input.ts";
import type { turnBudget } from "./projector-budget.ts";
import { tokensOf, type Price, type SdkUsage, type Tokens } from "./projector-usage.ts";
import { isRetryable, MAX_RETRIES, pause, retryDelay } from "./projector-retry.ts";

type ChatModel = ProjectorChatModel;

export interface ProjectorAnswerTarget {
  candidateId?: string;
  label?: string;
  resolved: ResolvedOpenAIProvider;
  wantedThinking?: Parameters<typeof thinkingBody>[1];
  reason?: string;
}

export async function streamProjectorAnswer<Tools extends ToolSet>({
  targets,
  modelFor,
  allowProviderFallback,
  wanted,
  maxOutputTokens,
  system,
  messages,
  tools,
  input,
  budget,
  options,
  onLimit,
  onTargetSwitch,
}: {
  targets: ProjectorAnswerTarget[];
  modelFor: (resolved: ResolvedOpenAIProvider, model?: string) => ChatModel;
  allowProviderFallback: boolean;
  wanted: Parameters<typeof thinkingBody>[1];
  maxOutputTokens?: number;
  system: string;
  messages: ModelMessage[];
  tools: Tools;
  input: ReturnType<typeof createTurnInput>;
  budget: ReturnType<typeof turnBudget>;
  options: Pick<AgentRunOptions, "abort" | "emit">;
  onLimit?: (target: ProjectorAnswerTarget, failure: AgentFailure) => void;
  onTargetSwitch?: (target: ProjectorAnswerTarget) => void;
}) {
  let targetIndex = 0;
  let target = targets[0]!;
  let resolved = target.resolved;
  let answering = modelFor(resolved);
  let style = resolved.thinking === false ? "none" : resolved.thinkingStyle;
  let thinking = thinkingBody(style, target.wantedThinking ?? wanted);
  let fallback = allowProviderFallback ? resolved.fallback : undefined;
  let price: Price | undefined = resolved.price;
  let text = "";
  /** What the first request of the answer found in the provider cache. */
  let firstRequest: Tokens | undefined;
  /** One entry per model request of the successful attempt; the last one fills the context window. */
  const requests: SdkUsage[] = [];
  let result: ReturnType<typeof streamText<typeof tools>>;
  const steps: StepResult<typeof tools>[] = [];
  let startedAnswer = false;
  // A request that fails before the model said anything is repeated; later the turn would replay.
  for (let attempt = 0; ; attempt++) {
    messages.push(...input.take());
    result = streamText({
      model: answering,
      system,
      messages,
      tools,
      // Run one model step at a time so additions also get a turn after a text-only answer.
      stopWhen: () => true,
      abortSignal: options.abort,
      maxRetries: 0,
      ...(maxOutputTokens ? { maxOutputTokens } : {}),
      providerOptions: chatProviderOptions(resolved.kind, thinking),
    });

    let failure: unknown;
    for await (const part of result.fullStream) {
      if (part.type === "error") {
        failure = part.error;
        break;
      }
      if (part.type === "text-delta") {
        startedAnswer = true;
        text += part.text;
        options.emit("text", { text: part.text });
      } else if (part.type === "reasoning-delta") {
        startedAnswer = true;
        options.emit("thought", { text: part.text });
      } else if (part.type === "tool-call") {
        startedAnswer = true;
        options.emit("tool", {
          id: part.toolCallId,
          name: part.toolName,
          input: part.input,
        });
      } else if (part.type === "finish-step") {
        firstRequest ??= tokensOf(part.usage);
        requests.push(part.usage);
      } else if (part.type === "tool-result") {
        options.emit("tool-result", {
          id: part.toolCallId,
          name: part.toolName,
          output: part.output,
        });
      } else if (part.type === "tool-error") {
        options.emit("tool-result", {
          id: part.toolCallId,
          name: part.toolName,
          error: part.error instanceof Error ? part.error.message : String(part.error),
        });
      }
    }
    if (failure === undefined) {
      messages.push(...(await result.response).messages);
      steps.push(...(await result.steps));
      const continuing = (await result.finishReason) === "tool-calls" || input.pending;
      const aborted = options.abort?.aborted === true;
      const overBudget =
        (continuing || aborted) &&
        (await Promise.all(budget.stopWhen.map(async (stop) => stop({ steps })))).some(Boolean);
      if (overBudget || aborted || !continuing) break;
      attempt = -1;
      continue;
    }

    const failureInfo = failureFromError(failure);
    const isLimit = failureInfo.class === "usage_limit";
    if (isLimit) onLimit?.(target, failureInfo);

    const retryable = isRetryable(failure);
    // Quota/plan limits switch directly to the next route candidate instead of waiting on retries.
    const routeNextOnLimit = targets.length > 1 && isLimit;
    if (
      !startedAnswer &&
      !routeNextOnLimit &&
      attempt < MAX_RETRIES &&
      !options.abort?.aborted &&
      retryable
    ) {
      const delay = retryDelay(attempt, failure);
      options.emit("status", { phase: "retrying", attempt: attempt + 1, delay });
      await pause(delay, options.abort);
      if (!options.abort?.aborted) continue;
    }
    // An ordinary provider keeps its configured fallback; routed candidates use only the visible route.
    if (!startedAnswer && fallback && !options.abort?.aborted && (retryable || isLimit)) {
      options.emit("status", {
        phase: "fallback",
        model: fallback.modelName,
        provider: resolved.name,
      });
      answering = modelFor(resolved, fallback.model);
      thinking = thinkingBody(fallback.thinking === false ? "none" : style, wanted);
      price = fallback.price;
      fallback = undefined;
      attempt = -1;
      continue;
    }
    // Failover to the next candidate works on retryable failures AND any usage_limit (even retryable: false).
    if (
      !startedAnswer &&
      targetIndex + 1 < targets.length &&
      !options.abort?.aborted &&
      (retryable || isLimit)
    ) {
      target = targets[++targetIndex]!;
      resolved = target.resolved;
      answering = modelFor(resolved);
      style = resolved.thinking === false ? "none" : resolved.thinkingStyle;
      thinking = thinkingBody(style, target.wantedThinking ?? wanted);
      price = resolved.price;
      fallback = allowProviderFallback ? resolved.fallback : undefined;
      onTargetSwitch?.(target);
      options.emit("status", {
        phase: "fallback",
        backend: "projector",
        model: resolved.modelName,
        provider: resolved.name,
        ...(target.candidateId ? { candidate: target.candidateId } : {}),
        ...(target.reason ? { reason: target.reason } : {}),
      });
      attempt = -1;
      continue;
    }
    options.emit("error", { error: failureInfo.message, failure: failureInfo });
    return undefined;
  }

  return { text, requests, firstRequest, price, resolved, target, steps };
}
