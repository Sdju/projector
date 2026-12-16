import type { OpenAIProviderPublic } from "../../provider/index.ts";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json" },
  });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Ошибка запроса");
  return data;
}

export interface ChatgptLoginStart {
  id: string;
  url: string;
  expiresAt: number;
}

export interface ChatgptLoginPoll {
  status: "pending" | "done" | "error";
  providerId?: string;
  error?: string;
}

export function startChatgptLogin(providerId: string): Promise<ChatgptLoginStart> {
  return request("/api/providers/chatgpt/login", {
    method: "POST",
    body: JSON.stringify({ providerId }),
  });
}

export function pollChatgptLogin(id: string): Promise<ChatgptLoginPoll> {
  return request(`/api/providers/chatgpt/login/${encodeURIComponent(id)}`);
}

export function cancelChatgptLogin(id: string): Promise<{ ok: true }> {
  return request("/api/providers/chatgpt/cancel", {
    method: "POST",
    body: JSON.stringify({ id }),
  });
}

export function logoutChatgpt(providerId: string): Promise<{ ok: true; revoked: boolean }> {
  return request("/api/providers/chatgpt/logout", {
    method: "POST",
    body: JSON.stringify({ providerId }),
  });
}

export function setChatgptBackgroundAllowed(
  providerId: string,
  allowed: boolean,
): Promise<{ ok: true }> {
  return request("/api/providers/chatgpt/background", {
    method: "PUT",
    body: JSON.stringify({ providerId, allowed }),
  });
}

export interface ChatgptPersonalAccess {
  lan: boolean;
  hub: boolean;
  activeHub: { url: string; deviceId: string } | null;
}

const PERSONAL_ACCESS_URL = "/api/providers/chatgpt/personal-access";

export function loadChatgptPersonalAccess(
  signal: AbortSignal,
): Promise<ChatgptPersonalAccess | null> {
  return request(PERSONAL_ACCESS_URL, { signal });
}

export function setChatgptPersonalAccess(
  channel: "lan" | "hub",
  allowed: boolean,
  hub?: ChatgptPersonalAccess["activeHub"],
): Promise<ChatgptPersonalAccess> {
  return request(PERSONAL_ACCESS_URL, {
    method: "PUT",
    body: JSON.stringify({
      channel,
      allowed,
      ...(channel === "hub" && hub ? { hubUrl: hub.url, hubDeviceId: hub.deviceId } : {}),
    }),
  });
}

export type { OpenAIProviderPublic };
