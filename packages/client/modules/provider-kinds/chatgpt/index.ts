import {
  CHATGPT_BASE_URL,
  CHATGPT_DEFAULT_MODEL,
  CHATGPT_PROVIDER_KIND,
  CHATGPT_PROVIDER_NAME,
} from "@ai-projector/core/modules/providers/chatgpt/index.ts";
import type { ProviderKindExtra, ProviderPreset } from "../../provider/index.ts";
import ChatGptDetails from "./ui/ChatGptDetails.vue";

export { ChatGptDetails };

/**
 * Sign in with ChatGPT: the provider has its own OAuth flow instead of an API-key field, and the
 * Responses endpoint is fixed. Only the already registered models are offered to the chat.
 */
export const chatgptPreset: ProviderPreset = {
  thinking: "openai",
  label: "ChatGPT (подписка)",
  name: CHATGPT_PROVIDER_NAME,
  url: CHATGPT_BASE_URL,
  model: CHATGPT_DEFAULT_MODEL,
  keyPlaceholder: "",
  hint: "Запросы используют лимит или разрешённые кредиты вашего плана ChatGPT. Доступность зависит от аккаунта и настроек OpenAI. Для Business может потребоваться разрешение администратора.",
  auth: "oauth",
  urlEditable: false,
  icon: "simple-icons:openai",
  quickLabel: "ChatGPT (подписка)",
  quickOrder: 4,
};

export const chatgptProviderExtra: ProviderKindExtra = {
  kind: CHATGPT_PROVIDER_KIND,
  component: ChatGptDetails,
};
