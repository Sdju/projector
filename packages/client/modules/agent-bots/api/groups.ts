import type {
  BotGroup,
  BotGroupMessage,
  BotGroupReplyMode,
} from "@ai-projector/core/modules/agent-bot/index.ts";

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

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(data.error || "Общие чаты недоступны") as Error & { status?: number };
    err.status = response.status;
    throw err;
  }
  return data as T;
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
  return call("/api/agent/bot-groups", { method: "POST", body: JSON.stringify(input) });
}

export function updateBotGroup(
  id: string,
  input: UpdateBotGroupInput,
): Promise<{ group: BotGroup; groups: BotGroup[] }> {
  return call(`/api/agent/bot-groups/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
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
    body: JSON.stringify(input),
  });
}

export function stopBotGroup(
  id: string,
  turnId?: string,
): Promise<{ stopped: number; group: BotGroup; messages: BotGroupMessage[] }> {
  return call(`/api/agent/bot-groups/${encodeURIComponent(id)}/stop`, {
    method: "POST",
    body: JSON.stringify(turnId ? { turnId } : {}),
  });
}
