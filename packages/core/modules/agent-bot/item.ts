/** Obligations (items) a bot keeps across individual runs, shared by server, API and page. */

export const BOT_ITEM_ID = /^item-[a-f0-9]{12}$/;
export const BOT_ITEM_LIMITS = {
  title: 200,
  doneMeans: 2_000,
  question: 2_000,
  comment: 4_000,
  comments: 100,
  links: 20,
  questions: 8,
  options: 8,
  label: 120,
  target: 2_000,
} as const;

export const BOT_ITEM_STATUSES = [
  "planned",
  "working",
  "waiting",
  "needs-user",
  "done",
  "canceled",
] as const;

export type BotItemStatus = (typeof BOT_ITEM_STATUSES)[number];

export type BotItemLink =
  | { kind: "job"; id: string; label?: string }
  | { kind: "workflow"; id: string; runId?: string; label?: string }
  | { kind: "pr"; url: string; label?: string }
  | { kind: "canvas"; id: string; label?: string }
  | { kind: "routine"; id: string; label?: string }
  | { kind: "url"; url: string; label?: string };

export interface BotItemQuestionOption {
  id: string;
  label: string;
  description?: string;
}

/** A question in the same shape as an agent question, so the work center can show one form. */
export interface BotItemQuestion {
  id: string;
  question: string;
  header?: string;
  options: BotItemQuestionOption[];
  multiple: boolean;
  custom?: boolean;
  optional?: boolean;
}

export interface BotItemComment {
  id: string;
  at: number;
  author: "user" | "bot" | "system";
  text: string;
}

export interface BotItem {
  id: string;
  botId: string;
  projectId: string;
  /** The bot's Home Chat id; the item does not keep its own conversation log. */
  chat: string;
  title: string;
  doneMeans: string;
  status: BotItemStatus;
  links: BotItemLink[];
  question: string | null;
  questions: BotItemQuestion[];
  comments: BotItemComment[];
  revision: number;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  /** Display-only bot name attached by the service when listing items. */
  botName?: string;
}

const textOf = (value: unknown, limit: number): string =>
  typeof value === "string" ? value.trim().slice(0, limit) : "";

export function normalizeBotItemStatus(value: unknown): BotItemStatus | undefined {
  return typeof value === "string" && (BOT_ITEM_STATUSES as readonly string[]).includes(value)
    ? (value as BotItemStatus)
    : undefined;
}

export function normalizeBotItemTitle(value: unknown): string | undefined {
  return textOf(value, BOT_ITEM_LIMITS.title) || undefined;
}

export function normalizeBotItemDoneMeans(value: unknown): string {
  return textOf(value, BOT_ITEM_LIMITS.doneMeans);
}

export function normalizeBotItemQuestionText(value: unknown): string | null {
  const text = textOf(value, BOT_ITEM_LIMITS.question);
  return text || null;
}

function isWebUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function linkOf(value: unknown): BotItemLink | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const label = textOf(row.label, BOT_ITEM_LIMITS.label);
  const base = label ? { label } : {};
  if (row.kind === "pr" || row.kind === "url") {
    const url = textOf(row.url, BOT_ITEM_LIMITS.target);
    if (!url || !isWebUrl(url)) return undefined;
    return { kind: row.kind, url, ...base };
  }
  if (!["job", "workflow", "canvas", "routine"].includes(String(row.kind))) return undefined;
  const id = textOf(row.id, BOT_ITEM_LIMITS.target);
  if (!id) return undefined;
  if (row.kind === "workflow") {
    const runId = textOf(row.runId, BOT_ITEM_LIMITS.target);
    return { kind: "workflow", id, ...(runId ? { runId } : {}), ...base };
  }
  return { kind: row.kind as "job" | "canvas" | "routine", id, ...base };
}

const linkKey = (link: BotItemLink): string =>
  link.kind === "pr" || link.kind === "url"
    ? `${link.kind}:${link.url}`
    : `${link.kind}:${link.id}${link.kind === "workflow" && link.runId ? `:${link.runId}` : ""}`;

export function normalizeBotItemLinks(value: unknown): BotItemLink[] {
  if (!Array.isArray(value)) return [];
  const links: BotItemLink[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const link = linkOf(item);
    if (!link) continue;
    const key = linkKey(link);
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(link);
    if (links.length >= BOT_ITEM_LIMITS.links) break;
  }
  return links;
}

function normalizeQuestions(value: unknown): BotItemQuestion[] {
  if (!Array.isArray(value)) return [];
  const questions: BotItemQuestion[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const question = textOf(row.question, BOT_ITEM_LIMITS.question);
    if (!question) continue;
    const id = textOf(row.id, 80) || `q${questions.length + 1}`;
    const header = textOf(row.header, 120);
    const options: BotItemQuestionOption[] = [];
    if (Array.isArray(row.options)) {
      for (const option of row.options.slice(0, BOT_ITEM_LIMITS.options)) {
        if (!option || typeof option !== "object" || Array.isArray(option)) continue;
        const data = option as Record<string, unknown>;
        const label = textOf(data.label, BOT_ITEM_LIMITS.label);
        if (!label) continue;
        const optionId = textOf(data.id, 80) || String(options.length);
        const description = textOf(data.description, 400);
        options.push({ id: optionId, label, ...(description ? { description } : {}) });
      }
    }
    questions.push({
      id,
      question,
      ...(header ? { header } : {}),
      options,
      multiple: row.multiple === true,
      ...(row.custom === true ? { custom: true } : {}),
      ...(row.optional === true ? { optional: true } : {}),
    });
    if (questions.length >= BOT_ITEM_LIMITS.questions) break;
  }
  return questions;
}

export function normalizeBotItemQuestions(value: unknown): BotItemQuestion[] {
  return normalizeQuestions(value);
}

export function normalizeBotItemComment(value: unknown): BotItemComment | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const text = textOf(row.text, BOT_ITEM_LIMITS.comment);
  const id = textOf(row.id, 80);
  const at = typeof row.at === "number" && Number.isFinite(row.at) ? row.at : 0;
  const author =
    row.author === "bot" || row.author === "system" || row.author === "user" ? row.author : "user";
  if (!id || !text || !at) return undefined;
  return { id, at, author, text };
}

export function normalizeBotItemComments(value: unknown): BotItemComment[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(normalizeBotItemComment)
    .filter((item): item is BotItemComment => !!item)
    .slice(-BOT_ITEM_LIMITS.comments);
}

export function botItemStatusLabel(status: BotItemStatus): string {
  const labels: Record<BotItemStatus, string> = {
    planned: "запланировано",
    working: "в работе",
    waiting: "ждёт",
    "needs-user": "ждёт вас",
    done: "готово",
    canceled: "отменено",
  };
  return labels[status];
}
