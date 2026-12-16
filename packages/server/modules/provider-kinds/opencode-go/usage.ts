import {
  OPENCODE_GO_DEFAULT_MODEL,
  OPENCODE_GO_BASE_URL,
  OPENCODE_GO_PROVIDER_KIND,
  OPENCODE_GO_USAGE_URL,
  OPENCODE_GO_USER_AGENT,
  OPENCODE_GO_WINDOWS,
  parseOpenCodeGoUsage,
} from "@ai-projector/core/modules/providers/opencode-go/index.ts";
import type {
  ProviderUsage,
  ProviderUsageContext,
  ProviderUsageResolver,
  ProviderUsageWindow,
} from "../../providers/index.ts";

export function goProviderWindows(payload: unknown): ProviderUsageWindow[] | null {
  const parsed = parseOpenCodeGoUsage(payload);
  if (!parsed) return null;
  return OPENCODE_GO_WINDOWS.map((window) => ({
    name: window.name,
    label: window.label,
    usedPercent: parsed[window.name].usedPercent,
    resetsAt: parsed[window.name].resetsAt,
    limited: parsed[window.name].limited,
  }));
}

function unavailable(message: string): ProviderUsage {
  return {
    status: "unavailable",
    period: null,
    currency: null,
    spend: null,
    quotas: [],
    windows: [],
    plan: null,
    credits: null,
    checkedAt: Date.now(),
    message,
  };
}

async function fetchUsage(key: string, signal: AbortSignal): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(OPENCODE_GO_USAGE_URL, {
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
        "User-Agent": OPENCODE_GO_USER_AGENT,
      },
      signal,
      redirect: "error",
    });
  } catch {
    throw new Error("Не удалось получить лимиты OpenCode Go");
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401) throw new Error("Ключ OpenCode Go отклонён");
    if (response.status === 403) throw new Error("Подписка OpenCode Go недоступна");
    throw new Error(`OpenCode Go: ошибка HTTP ${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error("Некорректный ответ OpenCode Go");
  }
}

/** Go quota uses the provider key in the vault, not the OpenCode CLI auth file. */
export async function readOpenCodeGoProviderUsage(
  context: ProviderUsageContext,
): Promise<ProviderUsage> {
  const key = context.apiKey.trim();
  if (!key) return unavailable("Сохраните ключ OpenCode Go, чтобы увидеть лимиты");
  try {
    const windows = goProviderWindows(await fetchUsage(key, context.signal));
    if (!windows) return unavailable("Лимиты OpenCode Go недоступны");
    return {
      status: "ready",
      period: null,
      currency: null,
      spend: null,
      quotas: [],
      windows,
      plan: "OpenCode Go",
      credits: null,
      checkedAt: Date.now(),
      message: null,
    };
  } catch (error) {
    return unavailable(
      error instanceof Error ? error.message : "Не удалось получить лимиты OpenCode Go",
    );
  }
}

export const opencodeGoUsageResolver: ProviderUsageResolver = {
  kind: OPENCODE_GO_PROVIDER_KIND,
  title: "OpenCode Go",
  description: "Окна подписки 5 часов, неделя и месяц по API-ключу Go.",
  url: OPENCODE_GO_BASE_URL,
  model: OPENCODE_GO_DEFAULT_MODEL,
  read: (context) => readOpenCodeGoProviderUsage(context),
};
