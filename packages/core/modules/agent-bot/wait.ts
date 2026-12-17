/** One-shot waits and reminders that wake a bot once at a chosen moment. */

export const BOT_WAIT_ID = /^wait-[a-f0-9]{12}$/;
export const BOT_WAIT_LIMITS = { prompt: 20_000 } as const;

export const BOT_WAIT_KINDS = ["wait", "reminder"] as const;
export type BotWaitKind = (typeof BOT_WAIT_KINDS)[number];

export const BOT_WAIT_STATUSES = [
  "pending",
  "queued",
  "running",
  "succeeded",
  "failed",
  "interrupted",
  "missed",
  "skipped",
  "canceled",
] as const;
export type BotWaitStatus = (typeof BOT_WAIT_STATUSES)[number];

export interface BotWait {
  id: string;
  botId: string;
  kind: BotWaitKind;
  prompt: string;
  fireAt: number;
  itemId: string | null;
  status: BotWaitStatus;
  error: string | null;
  resultPreview: string | null;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  endedAt: number | null;
  chatId: string;
  agentRunId: string | null;
  userTurnId: string | null;
  assistantTurnId: string | null;
}

export interface BotWakeActivity extends Omit<BotWait, "kind"> {
  kind: "wait" | "reminder" | "job" | "item";
  title?: string;
  trigger: "job" | "wait" | "reminder" | "answer";
}

export function normalizeBotWaitKind(value: unknown): BotWaitKind | undefined {
  if (value === undefined || value === null || value === "") return "wait";
  return value === "wait" || value === "reminder" ? value : undefined;
}

export function normalizeBotWaitPrompt(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const prompt = value.trim();
  if (!prompt || prompt.length > BOT_WAIT_LIMITS.prompt) return undefined;
  return prompt;
}

export function isBotWaitStatus(value: unknown): value is BotWaitStatus {
  return typeof value === "string" && (BOT_WAIT_STATUSES as readonly string[]).includes(value);
}
