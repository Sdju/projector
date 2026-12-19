import { generateText } from "ai";
import { driverForModel, providerKindDriver, type ProjectorChatModel } from "./kind-registry.ts";
import { createOpenAICompatibleClient } from "./openai-client.ts";
import type { ThinkingBody } from "./thinking.ts";
import type { ProviderKind, ResolvedOpenAIProvider } from "./types.ts";

export type { ProjectorChatModel };

/**
 * The chat model of the selected provider. Standard providers use the OpenAI-compatible chat
 * completions client; custom kinds delegate to their registered driver.
 */
export function createChatModel(
  provider: ResolvedOpenAIProvider,
  model = provider.model,
  background = false,
  sessionId?: string,
): ProjectorChatModel {
  const driver = providerKindDriver(provider.kind);
  if (driver) return driver.createModel(provider, model, { background, sessionId });
  return createOpenAICompatibleClient({
    openaiUrl: provider.url,
    openaiApiKey: provider.apiKey,
    kind: provider.kind,
  }).chatModel(model);
}

/** Checks whether a provider permits an automatic/background request. */
export async function assertProviderBackgroundAllowed(
  provider: Pick<ResolvedOpenAIProvider, "id" | "kind">,
): Promise<void> {
  await providerKindDriver(provider.kind)?.assertBackgroundAllowed?.(provider.id);
}

/** Service calls return one answer; drivers that require streaming on the wire override this path. */
export async function generateProviderText(options: Parameters<typeof generateText>[0]) {
  if (typeof options.model !== "string") {
    const driver = driverForModel(options.model);
    if (driver?.generateText) return driver.generateText(options);
  }
  return generateText(options);
}

/** Provider options for a thinking level; custom kinds translate fields through their driver. */
export function chatProviderOptions(
  kind: ProviderKind | undefined,
  thinking: ThinkingBody | undefined,
): Record<string, ThinkingBody> | undefined {
  if (!thinking) return;
  const driver = providerKindDriver(kind);
  if (driver?.providerOptions) return driver.providerOptions(thinking);
  return { qwenOpenai: thinking };
}
