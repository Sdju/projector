import type { ProviderKindDriver } from "../../providers/index.ts";
import { standardChatModel } from "../_/index.ts";

const LOCAL_HOST =
  /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[^.]+\.local)$/i;

function isLocalUrl(url: string): boolean {
  try {
    const withProtocol = /^https?:\/\//i.test(url) ? url : `http://${url}`;
    return LOCAL_HOST.test(new URL(withProtocol).hostname);
  } catch {
    return false;
  }
}

/** Built-in driver for local OpenAI-compatible servers (Ollama, LM Studio): no key, no balance. */
export const localProviderDriver: ProviderKindDriver = {
  kind: "local",
  auth: "key",
  thinkingStyle: "ollama",
  requiresKey: false,
  unsupportedBalanceMessage: "Локальному провайдеру баланс не нужен",
  matchUrl: isLocalUrl,
  createModel: (provider, modelId) => standardChatModel(provider, modelId),
};
