import {
  OPENROUTER_PROVIDER_KIND,
  OPENROUTER_PROVIDER_NAME,
  OPENROUTER_BASE_URL,
  OPENROUTER_DEFAULT_MODEL,
} from "@ai-projector/core/modules/providers/openrouter/index.ts";
import type { ProviderKindDriver } from "../../providers/index.ts";
import { standardChatModel } from "../_/index.ts";

/** Built-in driver for OpenRouter: own thinking dialect and shared catalog prices. */
export const openrouterProviderDriver: ProviderKindDriver = {
  kind: OPENROUTER_PROVIDER_KIND,
  auth: "key",
  thinkingStyle: "openrouter",
  matchUrl: (url) => url.includes("openrouter.ai"),
  useOpenRouterPrices: true,
  createModel: (provider, modelId) => standardChatModel(provider, modelId),
};

export const OPENROUTER_PROVIDER = {
  kind: OPENROUTER_PROVIDER_KIND,
  name: OPENROUTER_PROVIDER_NAME,
  url: OPENROUTER_BASE_URL,
  model: OPENROUTER_DEFAULT_MODEL,
} as const;
