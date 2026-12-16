import { OPENROUTER_BASE_URL } from "@ai-projector/core/modules/providers/openrouter/index.ts";
import { normalizeOpenAiBaseUrl } from "../../providers/index.ts";
import type {
  ProviderBalanceContext,
  ProviderBalanceReading,
  ProviderBalanceResolver,
} from "../../providers/index.ts";
import type { ProviderBalanceEntry } from "../../providers/index.ts";
import { OPENROUTER_PROVIDER } from "./driver.ts";
import { decimalNumberOrText, record, subtractDecimal } from "../_/index.ts";

/** OpenRouter `GET /api/v1/credits`: the wallet is purchased credits minus usage. */
export function openrouterEntries(payload: unknown): ProviderBalanceEntry[] | null {
  const data = record(record(payload)?.data);
  const credits = decimalNumberOrText(data?.total_credits);
  const usage = decimalNumberOrText(data?.total_usage);
  if (!credits || !usage) return null;
  const total = subtractDecimal(credits, usage);
  if (total === null) return null;
  return [{ currency: "USD", total, granted: "0", toppedUp: credits }];
}

function unavailable(message: string): ProviderBalanceReading {
  return { status: "unavailable", entries: [], available: null, message };
}

async function readOpenRouter(context: ProviderBalanceContext): Promise<ProviderBalanceReading> {
  if (!context.apiKey) return unavailable("Нет ключа API");
  const endpoint = `${new URL(normalizeOpenAiBaseUrl(context.url)).origin}/api/v1/credits`;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${context.apiKey}`, Accept: "application/json" },
      signal: context.signal,
      redirect: "error",
    });
  } catch {
    return unavailable("Не удалось получить баланс OpenRouter");
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401 || response.status === 403)
      return unavailable("OpenRouter отклонил ключ: для баланса нужен management key");
    return unavailable(`OpenRouter: ошибка HTTP ${response.status}`);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return unavailable("Некорректный ответ OpenRouter");
  }
  const entries = openrouterEntries(payload);
  if (!entries) return unavailable("Некорректный ответ OpenRouter");
  return { status: "ready", entries, available: null, message: null };
}

export const openrouterBalanceResolver: ProviderBalanceResolver = {
  kind: OPENROUTER_PROVIDER.kind,
  title: OPENROUTER_PROVIDER.name,
  url: OPENROUTER_BASE_URL,
  model: OPENROUTER_PROVIDER.model,
  read: readOpenRouter,
};
