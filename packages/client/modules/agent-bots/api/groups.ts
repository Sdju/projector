import type {
  BotGroup,
  BotGroupMessage,
  BotGroupReplyMode,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { requestJson, type RequestJsonOptions } from "../../../common/utilities/request-json.ts";

export interface CreateBotGroupInput {
  name: string;
  projectId?: string;
  memberBotIds: string[];
  replyMode?: BotGroupReplyMode;
}

export interface UpdateBotGroupInput {
  name?: string;
  memberBotIds?: string[];
  replyMode?: BotGroupReplyMode;
}

function call<T>(url: string, options?: RequestJsonOptions): Promise<T> {
  return requestJson<T>(url, { fallbackError: "Общие чаты недоступны", ...options });
}

export async function readBotGroups(): Promise<BotGroup[]> {
  return (await call<{ groups: BotGroup[] }>("/api/agent/bot-groups")).groups;
}

export async function readBotGroup(id: string): Promise<BotGroup> {
  return (await call<{ group: BotGroup }>(`/api/agent/bot-groups/${encodeURIComponent(id)}`)).group;
}

export function createBotGroup(
  input: CreateBotGroupInput,
): Promise<{ group: BotGroup; groups: BotGroup[] }> {
  return call("/api/agent/bot-groups", { method: "POST", json: input });
}

export function updateBotGroup(
  id: string,
  input: UpdateBotGroupInput,
): Promise<{ group: BotGroup; groups: BotGroup[] }> {
  return call(`/api/agent/bot-groups/${encodeURIComponent(id)}`, { method: "PUT", json: input });
}

export function deleteBotGroup(id: string): Promise<{ groups: BotGroup[] }> {
  return call(`/api/agent/bot-groups/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function readBotGroupMessages(
  id: string,
  options?: { limit?: number; beforeSequence?: number },
): Promise<{ group: BotGroup; messages: BotGroupMessage[]; hasMore?: boolean }> {
  const params = new URLSearchParams();
  if (options?.limit !== undefined) params.set("limit", String(options.limit));
  if (options?.beforeSequence !== undefined) {
    params.set("beforeSequence", String(options.beforeSequence));
  }
  const query = params.toString();
  return call(
    `/api/agent/bot-groups/${encodeURIComponent(id)}/messages${query ? `?${query}` : ""}`,
  );
}

export function sendBotGroupMessage(
  id: string,
  input: {
    text: string;
    content?: BotGroupMessage["content"];
    messageId?: string;
    revision?: number;
  },
): Promise<{ message: BotGroupMessage }> {
  return call(`/api/agent/bot-groups/${encodeURIComponent(id)}/messages`, {
    method: "POST",
    json: input,
  });
}

export function stopBotGroup(
  id: string,
  turnId?: string,
): Promise<{ stopped: number; group: BotGroup; messages: BotGroupMessage[] }> {
  return call(`/api/agent/bot-groups/${encodeURIComponent(id)}/stop`, {
    method: "POST",
    json: turnId ? { turnId } : {},
  });
}
