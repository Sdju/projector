import {
  OPENCODE_GO_USAGE_URL,
  OPENCODE_GO_USER_AGENT,
} from "@ai-projector/core/modules/providers/opencode-go/index.ts";
import { readOpenCodeGoKey } from "./credentials.ts";

export type GoUsageAudience = "cli" | "key";

function httpError(status: number, audience: GoUsageAudience): Error {
  if (status === 401) {
    return new Error(
      audience === "cli"
        ? "Авторизация OpenCode Go истекла; выполните opencode auth login"
        : "Ключ OpenCode Go отклонён",
    );
  }
  if (status === 403) return new Error("Подписка OpenCode Go недоступна");
  return new Error(`OpenCode Go: ошибка HTTP ${status}`);
}

/** Fixed official destination, bounded request, no upstream body in errors. */
export async function fetchGoUsage(
  key: string,
  timeoutMs = 10000,
  audience: GoUsageAudience = "key",
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(OPENCODE_GO_USAGE_URL, {
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
        "User-Agent": OPENCODE_GO_USER_AGENT,
      },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
  } catch {
    throw new Error("Не удалось получить лимиты OpenCode Go");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw httpError(response.status, audience);
  }
  try {
    return await response.json();
  } catch {
    throw new Error("Некорректный ответ OpenCode Go");
  }
}

/** CLI OpenCode stores the Go key; Projector never writes that file. */
export async function readGoUsage(timeoutMs = 10000): Promise<unknown> {
  return fetchGoUsage(await readOpenCodeGoKey(), timeoutMs, "cli");
}
