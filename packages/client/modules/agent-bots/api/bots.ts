import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";
import type { AgentRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import { requestJson, type RequestJsonOptions } from "../../../common/utilities/request-json.ts";

export type BotRoleConfig = Partial<Omit<AgentRoleSnapshot, "roleId" | "botId" | "name">>;

export type CreateBotInput =
  | { name: string; projectId?: string; allowedProjects?: string[]; role: string }
  | ({
      name: string;
      projectId?: string;
      allowedProjects?: string[];
      agent: string;
    } & BotRoleConfig);

export interface UpdateBotInput {
  name?: string;
  paused?: boolean;
  agent?: string;
  role?: BotRoleConfig;
  projectId?: string | null;
  allowedProjects?: string[] | null;
}

function call<T>(url: string, options?: RequestJsonOptions): Promise<T> {
  return requestJson<T>(url, { fallbackError: "Боты недоступны", ...options });
}

export async function readBots(): Promise<AgentBot[]> {
  return (await call<{ bots: AgentBot[] }>("/api/agent/bots")).bots;
}

export async function readBot(id: string): Promise<AgentBot> {
  const bot = (await readBots()).find((item) => item.id === id);
  if (!bot) throw new Error("Бот не найден");
  return bot;
}

export function createBot(input: CreateBotInput): Promise<{ bot: AgentBot; bots: AgentBot[] }> {
  return call("/api/agent/bots", { method: "POST", json: input });
}

export function updateBot(
  id: string,
  input: UpdateBotInput,
): Promise<{ bot: AgentBot; bots: AgentBot[] }> {
  return call(`/api/agent/bots/${encodeURIComponent(id)}`, { method: "PUT", json: input });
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
    json: { text },
  });
}

export function forgetBotMemory(id: string, fact: string): Promise<{ text: string }> {
  return call(`/api/agent/bots/${encodeURIComponent(id)}/memory`, {
    method: "DELETE",
    json: { fact },
  });
}
