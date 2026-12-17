import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Боты недоступны");
  return data as T;
}

export async function readBots(): Promise<AgentBot[]> {
  return (await call<{ bots: AgentBot[] }>("/api/agent/bots")).bots;
}

export async function readBot(id: string): Promise<AgentBot> {
  const bot = (await readBots()).find((item) => item.id === id);
  if (!bot) throw new Error("Бот не найден");
  return bot;
}

export function createBot(input: {
  name: string;
  role: string;
  projectId: string;
}): Promise<{ bot: AgentBot; bots: AgentBot[] }> {
  return call("/api/agent/bots", { method: "POST", body: JSON.stringify(input) });
}

export function updateBot(
  id: string,
  input: { name?: string; paused?: boolean },
): Promise<{ bot: AgentBot; bots: AgentBot[] }> {
  return call(`/api/agent/bots/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteBot(id: string): Promise<{ bots: AgentBot[] }> {
  return call(`/api/agent/bots/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function readBotMemory(id: string): Promise<{ text: string }> {
  return call(`/api/agent/bots/${encodeURIComponent(id)}/memory`);
}

export function writeBotMemory(id: string, text: string): Promise<{ text: string }> {
  return call(`/api/agent/bots/${encodeURIComponent(id)}/memory`, {
    method: "PUT",
    body: JSON.stringify({ text }),
  });
}

export function forgetBotMemory(id: string, fact: string): Promise<{ text: string }> {
  return call(`/api/agent/bots/${encodeURIComponent(id)}/memory`, {
    method: "DELETE",
    body: JSON.stringify({ fact }),
  });
}
