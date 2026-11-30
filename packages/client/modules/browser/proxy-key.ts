interface BrowserProxySession {
  key: string;
  isolatedOrigin: boolean;
}

let session: Promise<BrowserProxySession> | undefined;

/** Ключ origin прокси: сервер выдаёт его только странице Projector. */
export function browserProxySession(): Promise<BrowserProxySession> {
  session ??= fetch("/api/browser/session", { cache: "no-store" })
    .then(async (response) => {
      const data = await response.json();
      if (!response.ok || typeof data.key !== "string")
        throw new Error(data.error || "Прокси браузера недоступен");
      return { key: data.key as string, isolatedOrigin: data.isolatedOrigin === true };
    })
    .catch((error) => {
      session = undefined;
      throw error;
    });
  return session;
}
