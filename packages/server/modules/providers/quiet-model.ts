import { defaultSettingsMiddleware, wrapLanguageModel } from "ai";
import type { LanguageModel } from "ai";
import { envFallbackFromProcess, resolveOpenAIProvider } from "./provider-store.ts";
import {
  assertProviderBackgroundAllowed,
  chatProviderOptions,
  createChatModel,
} from "./provider-model.ts";
import { quietThinkingBody, thinkingBody, thinkingLevel } from "./thinking.ts";
import type { ModelPrice } from "./types.ts";

export interface QuietChatModelOptions {
  thinking?: string;
  thinkingBudget?: number;
}

/**
 * The chat's provider and model with thinking turned down by default: one cheap request, no tools
 * and no history. Callers such as workflows may opt into an explicit thinking level / budget.
 */
export async function quietChatModel(
  selection?: Record<string, string>,
  explicit = false,
  callOptions?: QuietChatModelOptions,
): Promise<{
  model: LanguageModel;
  provider: string;
  name: string;
  thinking?: string;
  price?: ModelPrice;
}> {
  const [providerId, ...rest] = (selection?.provider || "").split(":");
  const modelFromProvider = rest.join(":");
  const requestedModel = modelFromProvider || selection?.model || "";
  const resolved = await resolveOpenAIProvider({
    providerId,
    model: requestedModel,
    fallback: envFallbackFromProcess(),
  });
  if (!explicit) await assertProviderBackgroundAllowed(resolved);
  const provider = createChatModel(resolved, resolved.model, !explicit);
  const style = resolved.thinking === false ? "none" : resolved.thinkingStyle;
  const chosenThinking = callOptions?.thinking ?? selection?.thinking;
  const budget =
    callOptions?.thinkingBudget ??
    (selection?.thinkingBudget ? Number(selection.thinkingBudget) : undefined);
  const body = chosenThinking
    ? thinkingBody(style, chosenThinking, Number.isFinite(budget) ? budget : undefined)
    : quietThinkingBody(style);
  const appliedThinking = chosenThinking ? thinkingLevel(style, chosenThinking) : undefined;
  const options = chatProviderOptions(resolved.kind, body);
  const model = options
    ? wrapLanguageModel({
        model: provider,
        middleware: defaultSettingsMiddleware({
          settings: { providerOptions: options },
        }),
      })
    : provider;
  return {
    model,
    provider: resolved.id,
    name: resolved.modelName,
    ...(appliedThinking ? { thinking: appliedThinking } : {}),
    ...(resolved.price ? { price: resolved.price } : {}),
  };
}
