import {
  QWENCLOUD_PROVIDER_KIND,
  qwenCloudEndpoint,
} from "@ai-projector/core/modules/providers/qwencloud/index.ts";
import {
  createOpenAICompatibleClient,
  type ProviderKindDriver,
  type ProviderModelCatalogEntry,
} from "../../providers/index.ts";
import { baseId } from "../_/index.ts";

const ALIBABA_SOURCE = "https://www.alibabacloud.com/help/en/model-studio/model-pricing";

const QWEN: Record<string, ProviderModelCatalogEntry> = {
  "qwen4-max": {
    contextTokens: 1_000_000,
    price: { input: 1.5, output: 4.5, cacheRead: 0.15 },
    capabilities: ["tools", "reasoning", "vision", "video-input"],
    input: ["text", "image", "video"],
  },
  "qwen3.8-max": {
    contextTokens: 1_000_000,
    price: { input: 2, output: 6 },
    capabilities: ["tools", "reasoning", "vision", "video-input"],
    input: ["text", "image", "video"],
  },
  "qwen3.7-max": {
    contextTokens: 1_000_000,
    price: { input: 2.5, output: 7.5 },
    capabilities: ["tools", "reasoning", "vision"],
    input: ["text", "image"],
  },
  "qwen-max": { contextTokens: 32_768, price: { input: 1.6, output: 6.4 }, deprecated: true },
  "qwen3.7-plus": {
    contextTokens: 1_000_000,
    priceNote: "до 256K — $0,4/$1,6, до 1M — $1,2/$4,8 за 1 млн токенов",
    capabilities: ["tools", "reasoning", "vision"],
    input: ["text", "image"],
  },
  "qwen3.6-plus": { contextTokens: 1_000_000, price: { input: 0.5, output: 3 } },
  "qwen3.5-plus": {
    contextTokens: 1_000_000,
    priceNote: "до 256K — $0,4/$2,4, до 1M — $0,5/$3 за 1 млн токенов",
  },
  "qwen-plus": {
    contextTokens: 1_000_000,
    priceNote: "до 256K — $0,4/$1,2, до 1M — $1,2/$3,6 за 1 млн токенов",
  },
  "qwen3.8-flash": { contextTokens: 1_000_000, price: { input: 0.15, output: 0.47 } },
  "qwen3.7-flash": {
    contextTokens: 1_000_000,
    priceNote: "до 32K — $0,03/$0,13, до 256K — $0,1/$0,4, до 1M — $0,2/$0,8",
  },
  "qwen3.6-flash": {
    contextTokens: 1_000_000,
    priceNote: "до 256K — $0,25/$1,5, до 1M — $1/$4",
  },
  "qwen3.5-flash": { contextTokens: 1_000_000, price: { input: 0.1, output: 0.4 } },
  "qwen-flash": {
    contextTokens: 1_000_000,
    priceNote: "до 256K — $0,05/$0,4, до 1M — $0,25/$2",
  },
  "qwen3.5-omni-plus": {
    price: { input: 1.4, output: 8.3 },
    priceNote: "звук на входе — $11, звук на выходе — $44 за 1 млн токенов",
    capabilities: ["tools", "reasoning", "vision", "audio-input"],
    input: ["text", "image", "audio"],
  },
  "qwen3.5-omni-flash": {
    price: { input: 0.4, output: 2.2 },
    priceNote: "звук на входе — $3, звук на выходе — $11,9 за 1 млн токенов",
    capabilities: ["tools", "reasoning", "vision", "audio-input"],
    input: ["text", "image", "audio"],
  },
  "qwen3-omni-flash": {
    price: { input: 0.43, output: 3.06 },
    capabilities: ["tools", "reasoning", "vision", "audio-input"],
    input: ["text", "image", "audio"],
  },
  "qwen3-vl-plus": {
    contextTokens: 256_000,
    priceNote: "до 32K — $0,2/$1,6, до 128K — $0,3/$2,4, до 256K — $0,6/$4,8",
    capabilities: ["tools", "reasoning", "vision"],
    input: ["text", "image"],
  },
  "qwen-vl-ocr": {
    contextTokens: 256_000,
    price: { input: 0.07, output: 0.16 },
    capabilities: ["vision"],
    input: ["text", "image"],
  },
  "qwen3-coder-flash": {
    contextTokens: 1_000_000,
    priceNote: "до 32K — $0,3/$1,5, до 256K — $0,8/$4, до 1M — $1,6/$9,6",
    capabilities: ["tools", "reasoning"],
  },
  "qwen-mt-plus": { price: { input: 2.46, output: 7.37 } },
  "qwen-mt-flash": { price: { input: 0.16, output: 0.49 } },
  "qwen-mt-lite": { price: { input: 0.12, output: 0.36 } },
  "qwen-doc-turbo": { price: { input: 0.087, output: 0.144 } },
  "qwen-deep-research": { price: { input: 7.742, output: 23.367 } },
  "qwen3.8-2.4t-a95b": { contextTokens: 1_000_000, price: { input: 2, output: 6 } },
  "qwen3.8-27b": { contextTokens: 1_000_000, price: { input: 0.5, output: 3 } },
  "glm-5.3": { price: { input: 1.4, output: 4.4 }, capabilities: ["tools", "reasoning"] },
  "glm-5.2": { price: { input: 1.4, output: 4.4 }, capabilities: ["tools", "reasoning"] },
  "glm-5.2-fast-preview": { price: { input: 2.8, output: 8.8 } },
  "glm-5.3-prime": { price: { input: 2.8, output: 8.8 } },
  "glm-5.1": { price: { input: 1.4, output: 4.4 } },
  "kimi-k3": { price: { input: 2.827, output: 14.133 }, capabilities: ["tools", "reasoning"] },
  "kimi-k3.1-pro": { price: { input: 1.837, output: 9.611 } },
  "kimi-k2.7-code": { price: { input: 0.894, output: 3.713 } },
  "kimi-k2.6": { price: { input: 0.8939, output: 3.7131 } },
  "kimi-k2.5": { price: { input: 0.574, output: 3.011 } },
  "deepseek-v4.1-flash": {
    contextTokens: 1_000_000,
    price: { input: 0.3, output: 1.2 },
    priceNote: "в непиковые часы вдвое дешевле: $0,15/$0,6",
    capabilities: ["tools", "reasoning"],
  },
  "deepseek-v4-pro": {
    contextTokens: 1_000_000,
    price: { input: 2.4, output: 4.8 },
    capabilities: ["tools", "reasoning"],
  },
  "deepseek-v4-pro-0813": {
    contextTokens: 1_000_000,
    price: { input: 1.32, output: 3.96 },
    priceNote: "в непиковые часы вдвое дешевле: $0,66/$1,98",
  },
  "deepseek-v4-flash-0731": {
    contextTokens: 1_000_000,
    price: { input: 0.44, output: 1.32 },
    priceNote: "в непиковые часы вдвое дешевле: $0,22/$0,66",
  },
  "mindlab/macaron-v1-tall": { price: { input: 0.45, output: 2.6 } },
  "mindlab/macaron-v1.1-venti": { price: { input: 1.19, output: 3.74 } },
  "mindlab/macaron-v1.1-coding-venti": { price: { input: 1.19, output: 3.74 } },
  "mindlab/macaron-v1.1-venti-pro": { price: { input: 2, output: 10 } },
};

/** Built-in driver for QwenCloud: region-aware URL resolution, Qwen thinking dialect and tariff. */
export const qwencloudProviderDriver: ProviderKindDriver = {
  kind: QWENCLOUD_PROVIDER_KIND,
  auth: "key",
  thinkingStyle: "qwen",
  matchUrl: (url) =>
    url.includes("dashscope") || url.includes("aliyuncs.com") || url.includes("qwencloud"),
  resolveBaseUrl: (rawUrl) => qwenCloudEndpoint(rawUrl).openAiBase,
  authErrorHint: (status) =>
    status === 401 || status === 403
      ? "Проверьте, что ключ QwenCloud создан в регионе адреса провайдера."
      : undefined,
  catalogSource: ALIBABA_SOURCE,
  modelCatalogEntry: (id) => QWEN[id] ?? QWEN[baseId(id)],
  createModel: (provider, modelId) =>
    createOpenAICompatibleClient({
      openaiUrl: provider.url,
      openaiApiKey: provider.apiKey,
      kind: provider.kind,
    }).chatModel(modelId),
};
