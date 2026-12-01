export interface BrowserProxySession {
  key: string;
  isolatedOrigin: boolean;
}

let session: Promise<BrowserProxySession> | undefined;

/** Ключ origin прокси: сервер выдаёт его только странице Projector. */
export function browserProxySession(force = false): Promise<BrowserProxySession> {
  if (force) session = undefined;
  session ??= fetch("/api/browser/session", { cache: "no-store" })
    .then(async (response) => {
      let data: { key?: unknown; isolatedOrigin?: unknown; error?: unknown } = {};
      try {
        data = (await response.json()) as typeof data;
      } catch {
        // Сервер или промежуточный прокси вернул не-JSON ответ (например, HTML 502/503).
      }
      if (!response.ok || typeof data.key !== "string") {
        const message =
          typeof data.error === "string" && data.error.trim()
            ? data.error
            : `Прокси браузера недоступен (HTTP ${response.status})`;
        throw new Error(message);
      }
      return { key: data.key, isolatedOrigin: data.isolatedOrigin === true };
    })
    .catch((error: unknown) => {
      session = undefined;
      if (error instanceof TypeError)
        throw new Error("Не удалось связаться с сервером Projector для настройки прокси");
      throw error instanceof Error ? error : new Error("Прокси браузера недоступен");
    });
  return session;
}
