import { defaultSettingsMiddleware, wrapLanguageModel } from "ai";
import type { LanguageModel } from "ai";
import { envFallbackFromProcess, resolveOpenAIProvider } from "./provider-store.ts";
import {
  assertProviderBackgroundAllowed,
  chatProviderOptions,
  createChatModel,
} from "./provider-model.ts";
import { quietThinkingBody } from "./thinking.ts";
import type { ModelPrice } from "./types.ts";

/**
 * The chat's provider and model with thinking turned down: one cheap request, no tools and no
 * history. Used by the small Projector requests that sit beside the chat (Form Doctor, Lens).
 */
export async function quietChatModel(
  selection?: Record<string, string>,
  explicit = false,
): Promise<{
  model: LanguageModel;
  provider: string;
  name: string;
  price?: ModelPrice;
}> {
  const [providerId, ...rest] = (selection?.provider || "").split(":");
  const resolved = await resolveOpenAIProvider({
    providerId,
    model: rest.join(":"),
    fallback: envFallbackFromProcess(),
  });
  if (!explicit) await assertProviderBackgroundAllowed(resolved);
  const provider = createChatModel(resolved, resolved.model, !explicit);
  const style = resolved.thinking === false ? "none" : resolved.thinkingStyle;
  const quiet = quietThinkingBody(style);
  const options = chatProviderOptions(resolved.kind, quiet);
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
    ...(resolved.price ? { price: resolved.price } : {}),
  };
}
