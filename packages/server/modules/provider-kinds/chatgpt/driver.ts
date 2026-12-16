import { APICallError, streamText } from "ai";
import {
  CHATGPT_BASE_URL,
  CHATGPT_PROVIDER_KIND,
  CHATGPT_USAGE_URL,
} from "@ai-projector/core/modules/providers/chatgpt/index.ts";
import type { ProviderKindDriver } from "../../providers/index.ts";
import { CHATGPT_PLAN_LIMIT_CODE } from "./constants.ts";
import {
  assertChatgptBackgroundAllowed,
  chatgptConnection,
  clearChatgptCredential,
} from "./credentials.ts";
import { chatgptModel } from "./model.ts";
import { chatgptFallbackModels, chatgptModelContext, listChatgptModels } from "./models.ts";

export function isChatgptPlanLimit(error: unknown): boolean {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === CHATGPT_PLAN_LIMIT_CODE
  )
    return true;
  if (!APICallError.isInstance(error)) return false;
  const data = error.data as
    | {
        error?: { code?: unknown };
        response?: { error?: { code?: unknown } };
      }
    | undefined;
  return (data?.error?.code ?? data?.response?.error?.code) === CHATGPT_PLAN_LIMIT_CODE;
}

/** Built-in driver for the ChatGPT subscription provider (OAuth + Responses API). */
export const chatgptProviderDriver: ProviderKindDriver = {
  kind: CHATGPT_PROVIDER_KIND,
  auth: "oauth",
  fixedUrl: CHATGPT_BASE_URL,
  thinkingStyle: "openai",
  gateway: false,
  gatewayError: "Провайдер ChatGPT доступен только в чате Projector",
  publicMeta: (providerId) => chatgptConnection(providerId),
  controlMeta: (provider) => ({
    backgroundAllowed: provider.backgroundAllowed === true,
    usageLink: {
      label: "План ChatGPT",
      url: CHATGPT_USAGE_URL,
      title: "Управлять расходом плана в ChatGPT",
    },
  }),
  onRetire: (providerId) => clearChatgptCredential(providerId),
  async listModels(saved) {
    const listed = saved && (await listChatgptModels(saved.id));
    if (listed?.length) return listed;
    if (saved?.models.length) return saved.models.map(({ id }) => id);
    return chatgptFallbackModels();
  },
  decorateModelCatalog(ids, details) {
    // The plan serves a capped window that differs from the public model catalog.
    for (const id of ids) {
      details[id] = { ...details[id], contextTokens: chatgptModelContext(id) };
    }
  },
  createModel: (provider, modelId, options) =>
    chatgptModel(provider.id, modelId, options?.background === true),
  providerOptions(thinking) {
    const effort = thinking.reasoning_effort;
    if (typeof effort !== "string" || !effort) return;
    // gpt-6 models start at low; minimal is a gpt-5 level and would be rejected there.
    return { openai: { reasoningEffort: effort === "minimal" ? "low" : effort } };
  },
  assertBackgroundAllowed: (providerId) => assertChatgptBackgroundAllowed(providerId),
  ownsModel: (model) => model.provider === "chatgpt.responses",
  async generateText(options) {
    // Service calls return one answer, but ChatGPT plan usage requires SSE on the wire.
    const result = streamText({ ...options, maxRetries: 0 });
    for await (const event of result.fullStream) {
      if (event.type === "error") throw event.error;
      if (event.type === "abort") throw options.abortSignal?.reason ?? new Error("Запрос отменён");
      if (event.type === "finish" && ["error", "interrupted"].includes(event.finishReason))
        throw new Error("ChatGPT не завершил ответ");
    }
    const [text, usage] = await Promise.all([result.text, result.totalUsage]);
    return { text, usage };
  },
  classifyError(error) {
    if (!isChatgptPlanLimit(error)) return;
    return {
      class: "usage_limit",
      code: CHATGPT_PLAN_LIMIT_CODE,
      retryable: false,
      message:
        "Достигнут лимит плана ChatGPT или лимит Projector. Проверьте расход в настройках ChatGPT.",
      action: {
        label: "Управлять расходом в ChatGPT",
        url: CHATGPT_USAGE_URL,
      },
    };
  },
};
