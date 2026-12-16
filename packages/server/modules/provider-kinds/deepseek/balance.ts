import { DEEPSEEK_BASE_URL } from "@ai-projector/core/modules/providers/deepseek/index.ts";
import { normalizeOpenAiBaseUrl } from "../../providers/index.ts";
import type {
  ProviderBalanceContext,
  ProviderBalanceReading,
  ProviderBalanceResolver,
} from "../../providers/index.ts";
import type { ProviderBalanceEntry } from "../../providers/index.ts";
import { DEEPSEEK_PROVIDER } from "./driver.ts";
import { record, decimalText as amount } from "../_/index.ts";

/** DeepSeek `GET /user/balance`: amounts are decimal strings, one entry per currency. */
export function deepseekEntries(payload: unknown): ProviderBalanceEntry[] | null {
  const infos = record(payload)?.balance_infos;
  if (!Array.isArray(infos)) return null;
  const entries: ProviderBalanceEntry[] = [];
  for (const item of infos) {
    const info = record(item);
    const total = amount(info?.total_balance);
    const granted = amount(info?.granted_balance);
    const toppedUp = amount(info?.topped_up_balance);
    if (typeof info?.currency !== "string" || !info.currency || !total || !granted || !toppedUp)
      return null;
    entries.push({ currency: info.currency, total, granted, toppedUp });
  }
  return entries;
}

function unavailable(message: string): ProviderBalanceReading {
  return { status: "unavailable", entries: [], available: null, message };
}

async function readDeepseek(context: ProviderBalanceContext): Promise<ProviderBalanceReading> {
  if (!context.apiKey) return unavailable("Нет ключа API");
  // The balance lives next to the chat API, so the key only goes where it already goes.
  const endpoint = `${new URL(normalizeOpenAiBaseUrl(context.url)).origin}/user/balance`;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${context.apiKey}`, Accept: "application/json" },
      signal: context.signal,
      redirect: "error",
    });
  } catch {
    return unavailable("Не удалось получить баланс DeepSeek");
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401) return unavailable("DeepSeek отклонил ключ API");
    return unavailable(`DeepSeek: ошибка HTTP ${response.status}`);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return unavailable("Некорректный ответ DeepSeek");
  }
  const entries = deepseekEntries(payload);
  if (!entries) return unavailable("Некорректный ответ DeepSeek");
  const flag = record(payload)?.is_available;
  return {
    status: "ready",
    entries,
    available: typeof flag === "boolean" ? flag : null,
    message: null,
  };
}

export const deepseekBalanceResolver: ProviderBalanceResolver = {
  kind: DEEPSEEK_PROVIDER.kind,
  title: DEEPSEEK_PROVIDER.name,
  url: DEEPSEEK_BASE_URL,
  model: DEEPSEEK_PROVIDER.model,
  read: readDeepseek,
};
