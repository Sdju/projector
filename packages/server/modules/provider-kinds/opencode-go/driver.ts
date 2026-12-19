import {
  OPENCODE_GO_BASE_URL,
  OPENCODE_GO_CONSOLE_URL,
  OPENCODE_GO_PROVIDER_KIND,
  OPENCODE_GO_USER_AGENT,
} from "@ai-projector/core/modules/providers/opencode-go/index.ts";
import { createOpenAICompatibleClient, type ProviderKindDriver } from "../../providers/index.ts";

const opencodeGoHeaders = { "User-Agent": OPENCODE_GO_USER_AGENT };

/** OpenAI-compatible chat against the Go inference host; the key lives in the provider vault. */
export const opencodeGoProviderDriver: ProviderKindDriver = {
  kind: OPENCODE_GO_PROVIDER_KIND,
  auth: "key",
  fixedUrl: OPENCODE_GO_BASE_URL,
  thinkingStyle: "openai",
  matchUrl: (url) => url.includes("opencode.ai") && /\/go(\/|$)/.test(url),
  headers: opencodeGoHeaders,
  controlMeta: () => ({
    usageLink: {
      label: "OpenCode Go",
      url: OPENCODE_GO_CONSOLE_URL,
      title: "Лимиты и модели в консоли OpenCode",
    },
  }),
  createModel: (provider, modelId, options) =>
    createOpenAICompatibleClient({
      openaiUrl: provider.url,
      openaiApiKey: provider.apiKey,
      kind: provider.kind,
      headers: {
        ...opencodeGoHeaders,
        "x-opencode-session": options?.sessionId || crypto.randomUUID(),
      },
    }).chatModel(modelId),
};
