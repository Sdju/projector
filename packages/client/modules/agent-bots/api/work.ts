import type { BotItem, BotWait } from "@ai-projector/core/modules/agent-bot/index.ts";
import { deviceApiUrl } from "../../agent-core/index.ts";

async function call<T>(url: string, init?: RequestInit, failure = "Боты недоступны"): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || failure);
  return data as T;
}

const post = <T>(url: string, body?: unknown, failure?: string) =>
  call<T>(
    url,
    { method: "POST", ...(body !== undefined ? { body: JSON.stringify(body) } : {}) },
    failure,
  );

const botBase = (botId: string) => `/api/agent/bots/${encodeURIComponent(botId)}`;
const itemUrl = (botId: string, itemId: string, suffix = "") =>
  `${botBase(botId)}/items/${encodeURIComponent(itemId)}${suffix}`;

export const readAllBotItems = async (base?: string, signal?: AbortSignal): Promise<BotItem[]> =>
  (
    await call<{ items?: BotItem[] }>(
      deviceApiUrl(base, "/api/agent/bot-items"),
      { signal },
      "Не удалось прочитать обязательства",
    )
  ).items ?? [];

export const readBotItems = async (botId: string, base?: string): Promise<BotItem[]> =>
  (
    await call<{ items?: BotItem[] }>(
      deviceApiUrl(base, `${botBase(botId)}/items`),
      undefined,
      "Не удалось прочитать обязательства",
    )
  ).items ?? [];

export const createBotItem = (botId: string, input: Record<string, unknown>) =>
  post<{ item: BotItem; items: BotItem[] }>(`${botBase(botId)}/items`, input);

export const updateBotItem = (botId: string, itemId: string, input: Record<string, unknown>) =>
  call<{ item: BotItem; items?: BotItem[] }>(itemUrl(botId, itemId), {
    method: "PUT",
    body: JSON.stringify(input),
  });

export const deleteBotItem = (botId: string, itemId: string) =>
  call<{ items: BotItem[] }>(itemUrl(botId, itemId), { method: "DELETE" });

export const commentBotItem = (botId: string, itemId: string, text: string) =>
  post<{ item: BotItem }>(itemUrl(botId, itemId, "/comments"), { text });

export const answerBotItem = (
  botId: string,
  itemId: string,
  input: { text?: string; answers?: Record<string, string[]> | null },
  base?: string,
) =>
  post<{ item: BotItem }>(
    deviceApiUrl(base, itemUrl(botId, itemId, "/answer")),
    input,
    "Не удалось передать ответ",
  );

export const readBotWaits = async (botId: string): Promise<BotWait[]> =>
  (
    await call<{ waits?: BotWait[] }>(
      `${botBase(botId)}/waits`,
      undefined,
      "Не удалось прочитать ожидания",
    )
  ).waits ?? [];

export const createBotWait = (botId: string, input: Record<string, unknown>) =>
  post<{ wait: BotWait; waits: BotWait[] }>(`${botBase(botId)}/waits`, input);

export const cancelBotWait = (botId: string, waitId: string) =>
  post<{ wait: BotWait; waits: BotWait[] }>(
    `${botBase(botId)}/waits/${encodeURIComponent(waitId)}/cancel`,
  );
