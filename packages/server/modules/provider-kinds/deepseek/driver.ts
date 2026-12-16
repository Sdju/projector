import {
  DEEPSEEK_PROVIDER_KIND,
  DEEPSEEK_PROVIDER_NAME,
  DEEPSEEK_BASE_URL,
  DEEPSEEK_DEFAULT_MODEL,
} from "@ai-projector/core/modules/providers/deepseek/index.ts";
import type { ProviderKindDriver, ProviderModelCatalogEntry } from "../../providers/index.ts";
import { baseId, standardChatModel } from "../_/index.ts";

const DEEPSEEK_SOURCE = "https://api-docs.deepseek.com/quick_start/pricing";

const DEEPSEEK: Record<string, ProviderModelCatalogEntry> = {
  "deepseek-flash": {
    contextTokens: 1_000_000,
    maxOutputTokens: 384_000,
    price: { input: 0.3, output: 1.2, cacheRead: 0.006 },
    priceNote: "в непиковые часы вдвое дешевле; попадание в кэш — $0,006 за 1 млн",
    capabilities: ["tools", "reasoning", "vision", "json"],
    input: ["text", "image"],
  },
  "deepseek-v4-pro": {
    contextTokens: 1_000_000,
    maxOutputTokens: 384_000,
    price: { input: 1.32, output: 3.96, cacheRead: 0.044 },
    priceNote: "в непиковые часы вдвое дешевле; попадание в кэш — $0,044 за 1 млн",
    capabilities: ["tools", "reasoning", "json"],
  },
};

/** Built-in driver for DeepSeek's API: its own thinking dialect and tariff table. */
export const deepseekProviderDriver: ProviderKindDriver = {
  kind: DEEPSEEK_PROVIDER_KIND,
  auth: "key",
  thinkingStyle: "deepseek",
  matchUrl: (url) => url.includes("deepseek.com"),
  catalogSource: DEEPSEEK_SOURCE,
  modelCatalogEntry: (id) => DEEPSEEK[id] ?? DEEPSEEK[baseId(id)],
  createModel: (provider, modelId) => standardChatModel(provider, modelId),
};

export const DEEPSEEK_PROVIDER = {
  kind: DEEPSEEK_PROVIDER_KIND,
  name: DEEPSEEK_PROVIDER_NAME,
  url: DEEPSEEK_BASE_URL,
  model: DEEPSEEK_DEFAULT_MODEL,
} as const;
