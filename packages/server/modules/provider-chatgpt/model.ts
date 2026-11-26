import { createOpenAI } from "@ai-sdk/openai";
import { wrapLanguageModel, type LanguageModel } from "ai";
import { CHATGPT_BASE_URL } from "@ai-projector/core/modules/providers/index.ts";
import { chatgptAccessToken } from "./credentials.ts";
import { assertChatgptLocalUse } from "./access.ts";

/**
 * The subscription answers through the Responses API. The key resolver runs before every request,
 * so a refresh made between two steps is picked up without rebuilding the model.
 */
export function chatgptModel(
  providerId: string,
  model: string,
  background = false,
): Exclude<LanguageModel, string> {
  const responses = createOpenAI({
    name: "chatgpt",
    baseURL: CHATGPT_BASE_URL,
    apiKey: () => chatgptAccessToken(providerId, background),
    headers: { originator: "projector" },
    fetch: (input, init) => {
      assertChatgptLocalUse();
      return fetch(input, { ...init, redirect: "error" });
    },
  }).responses(model);
  // The ChatGPT backend rejects a requested output limit, and OpenAI counts one against the plan.
  return wrapLanguageModel({
    model: responses,
    middleware: {
      transformParams: async ({ params }) => {
        const { maxOutputTokens: _, ...rest } = params;
        const providerOptions = { ...rest.providerOptions };
        const openai = (providerOptions.openai ?? {}) as Record<string, unknown>;
        return {
          ...rest,
          tools: rest.tools?.map((tool) =>
            tool.type === "function"
              ? {
                  ...tool,
                  providerOptions: {
                    ...tool.providerOptions,
                    openai: {
                      ...tool.providerOptions?.openai,
                      namespace: { name: "projector", description: "Tools executed by Projector" },
                    },
                  },
                }
              : tool,
          ),
          providerOptions: {
            ...providerOptions,
            openai: { ...openai, store: false, systemMessageMode: "developer" },
          },
        };
      },
    },
  });
}
