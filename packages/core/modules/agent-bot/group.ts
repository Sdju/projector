import type { MessagePart } from "../agent-message/index.ts";
import type { AgentBot } from "./index.ts";

export const BOT_GROUP_ID = /^grp-[a-f0-9]{12}$/;

export const BOT_GROUP_LIMITS = {
  name: 80,
  projectId: 256,
  members: 20,
  message: 16_000,
  contextChars: 12_000,
  historyMessages: 40,
} as const;

export type BotGroupReplyMode =
  | { kind: "mentions" }
  | { kind: "all" }
  | { kind: "bot"; botId: string };

export interface BotGroupMember {
  botId: string;
  /** Hidden per-room chat id in history.sqlite (separate from the bot's Home Chat). */
  chatId: string;
  joinedAt: number;
}

export interface BotGroup {
  id: string;
  name: string;
  /** Optional primary project; omitted for universal rooms. */
  projectId?: string;
  members: BotGroupMember[];
  replyMode: BotGroupReplyMode;
  revision: number;
  createdAt: number;
  updatedAt: number;
}

export type BotGroupTurnStatus = "queued" | "running" | "done" | "error" | "stopped";

export interface BotGroupTool {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  input?: string;
  detail: string;
  parent?: string;
  kind?: string;
  label?: string;
  paths?: string[];
  startedAt?: number;
  endedAt?: number;
}

export type BotGroupPart =
  | { type: "text" | "thought"; text: string }
  | { type: "tool"; id: string };

export interface BotGroupTurn {
  id: string;
  messageId: string;
  groupId: string;
  botId: string;
  botName: string;
  agent: string;
  chatId: string;
  status: BotGroupTurnStatus;
  text: string;
  tools?: BotGroupTool[];
  parts?: BotGroupPart[];
  error?: string;
  runId?: string;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
}

export type BotGroupAuthor = { kind: "owner" } | { kind: "bot"; botId: string; botName: string };

export interface BotGroupMessage {
  id: string;
  sequence: number;
  groupId: string;
  author: BotGroupAuthor;
  content?: MessagePart[];
  text: string;
  createdAt: number;
  turns: BotGroupTurn[];
}

export interface BotGroupMention {
  start: number;
  end: number;
  leading: boolean;
  match: "member" | "everyone" | "ambiguous" | "none";
  ids: string[];
}

export type BotGroupAudienceResult =
  | { ok: true; botIds: string[]; addressed: boolean }
  | {
      ok: false;
      code: "ambiguous" | "unavailable" | "replier_not_member";
      error: string;
    };

export function normalizeBotGroupName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.trim().replace(/\s+/g, " ").slice(0, BOT_GROUP_LIMITS.name);
  return clean || undefined;
}

export function normalizeBotGroupReplyMode(
  value: unknown,
  memberBotIds?: readonly string[],
): BotGroupReplyMode {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { kind: "mentions" };
  const row = value as Record<string, unknown>;
  if (row.kind === "all") return { kind: "all" };
  if (row.kind === "bot" && typeof row.botId === "string" && row.botId.trim()) {
    const botId = row.botId.trim();
    if (!memberBotIds || memberBotIds.includes(botId)) return { kind: "bot", botId };
  }
  return { kind: "mentions" };
}

export function groupAllowsProject(
  group: Pick<BotGroup, "projectId">,
  projectId: string | undefined,
): boolean {
  if (!group.projectId) return true;
  return Boolean(projectId) && group.projectId === projectId;
}

export function isBotGroupTurnActive(status: BotGroupTurnStatus): boolean {
  return status === "queued" || status === "running";
}

const EVERYONE = "@everyone";
const MENTION_START = /(^|[^\p{L}\p{N}_.@])@/gu;
const MENTION_END = /^(?:$|[\s,:;!?)\]\u2014\u2013»"']|\.{1,3}(?:\s|$|[)\]\u2014\u2013»"']))/u;
const LEADING_GAP = /^[\s,:!?]*$/u;
const QUOTED_FILE_REF = /@"[^"\n]+"/gu;
// Blank out code blocks, inline code, blockquotes, quoted strings and @file paths in place.
const UNADDRESSED_TEXT =
  /@(?:[\\/~.]|[a-zA-Z]:[\\/])\S*|@[^\s@]*[\\/][^\s@]*|```[\s\S]*?(?:```|(?![\s\S]))|~~~[\s\S]*?(?:~~~|(?![\s\S]))|`[^`\n]*`|^[ \t]*>.*$|\u201c[^\u201d]*\u201d|«[^»\n]*»|"[^"\n]*"/gmu;

const blank = (span: string) => " ".repeat(span.length);

type NamedBot = Pick<AgentBot, "id" | "name">;

export function parseBotGroupMentions(
  text: string,
  members: readonly NamedBot[],
): BotGroupMention[] {
  const masked = text.replace(QUOTED_FILE_REF, blank).replace(UNADDRESSED_TEXT, blank);
  const everyone = members.map((bot) => bot.id);
  const mentions: BotGroupMention[] = [];
  let leadingEnd: number | null = 0;

  for (const found of masked.matchAll(MENTION_START)) {
    const start = (found.index ?? 0) + found[1].length;
    if (start < (mentions.at(-1)?.end ?? 0)) continue;
    const rest = masked.slice(start);
    const leading: boolean =
      leadingEnd !== null && LEADING_GAP.test(masked.slice(leadingEnd, start));
    const matched = members.filter(
      (bot) =>
        rest.slice(1, 1 + bot.name.length).toLocaleLowerCase() === bot.name.toLocaleLowerCase() &&
        MENTION_END.test(rest.slice(1 + bot.name.length)),
    );
    const longest = Math.max(0, ...matched.map((bot) => bot.name.length));
    const best = matched.filter((bot) => bot.name.length === longest);
    const broadcast = /^@everyone/iu.test(rest) && MENTION_END.test(rest.slice(EVERYONE.length));
    const clash = broadcast && longest === EVERYONE.length - 1;

    const mention: BotGroupMention =
      broadcast && best.length === 0
        ? { start, end: start + EVERYONE.length, leading, match: "everyone", ids: everyone }
        : best.length > 0
          ? {
              start,
              end: start + 1 + longest,
              leading,
              match: best.length > 1 || clash ? "ambiguous" : "member",
              ids: best.map((bot) => bot.id),
            }
          : {
              start,
              end: start + (/^@[^\s@]*/u.exec(rest)?.[0].length ?? 1),
              leading,
              match: "none",
              ids: [],
            };
    mentions.push(mention);
    leadingEnd = leading ? mention.end : null;
  }
  return mentions;
}

function memberRoster(group: Pick<BotGroup, "members">, bots: readonly NamedBot[]): NamedBot[] {
  const byId = new Map(bots.map((bot) => [bot.id, bot]));
  const roster: NamedBot[] = [];
  for (const member of group.members) {
    const bot = byId.get(member.botId);
    if (bot) roster.push(bot);
  }
  return roster;
}

function replyModeFallback(
  group: Pick<BotGroup, "members" | "replyMode">,
  roster: readonly NamedBot[],
): string[] {
  const ids = roster.map((bot) => bot.id);
  if (group.replyMode.kind === "all") return ids;
  if (group.replyMode.kind === "bot") {
    return ids.includes(group.replyMode.botId) ? [group.replyMode.botId] : [];
  }
  return [];
}

export function resolveBotGroupAudience(
  text: string,
  group: Pick<BotGroup, "members" | "replyMode">,
  bots: readonly NamedBot[],
): BotGroupAudienceResult {
  const roster = memberRoster(group, bots);
  const mentions = parseBotGroupMentions(text, roster);
  if (mentions.some((item) => item.match === "ambiguous")) {
    return {
      ok: false,
      code: "ambiguous",
      error: "Неоднозначное @упоминание: несколько участников имеют одинаковое имя",
    };
  }
  if (mentions.some((item) => item.leading && item.match === "none")) {
    return {
      ok: false,
      code: "unavailable",
      error: "Упомянутый участник не состоит в этом общем чате",
    };
  }
  const targets = [...new Set(mentions.flatMap((item) => item.ids))];
  if (targets.length > 0) return { ok: true, botIds: targets, addressed: true };
  const fallback = replyModeFallback(group, roster);
  if (group.replyMode.kind === "bot" && fallback.length === 0) {
    return {
      ok: false,
      code: "replier_not_member",
      error: "Бот по умолчанию больше не состоит в этом общем чате",
    };
  }
  return { ok: true, botIds: fallback, addressed: false };
}

export function previewBotGroupDraftAudience(
  draft: string,
  group: Pick<BotGroup, "members" | "replyMode">,
  bots: readonly NamedBot[],
): BotGroupAudienceResult {
  const roster = memberRoster(group, bots);
  const mentions = parseBotGroupMentions(draft, roster).filter(
    (item) => !(item.match === "none" && item.end === draft.length),
  );
  if (mentions.some((item) => item.match === "ambiguous")) {
    return {
      ok: false,
      code: "ambiguous",
      error: "Неоднозначное @упоминание",
    };
  }
  if (mentions.some((item) => item.leading && item.match === "none")) {
    return {
      ok: false,
      code: "unavailable",
      error: "Участник не найден в комнате",
    };
  }
  const targets = [...new Set(mentions.flatMap((item) => item.ids))];
  if (targets.length > 0) return { ok: true, botIds: targets, addressed: true };
  const fallback = replyModeFallback(group, roster);
  if (group.replyMode.kind === "bot" && fallback.length === 0) {
    return {
      ok: false,
      code: "replier_not_member",
      error: "Бот по умолчанию недоступен",
    };
  }
  return { ok: true, botIds: fallback, addressed: false };
}

/**
 * Builds the delta room history since `memberBotId`'s last completed reply in the room.
 * Oldest entries are dropped first to stay within `maxChars`.
 */
export function buildBotGroupContext(
  messages: readonly BotGroupMessage[],
  memberBotId: string,
  maxChars: number = BOT_GROUP_LIMITS.contextChars,
  chatId?: string,
): string {
  let lastRepliedIndex = -1;
  let lastReplyStartedAt: number | undefined;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const reply = messages[i].turns.find(
      (turn) =>
        turn.botId === memberBotId && turn.status === "done" && (!chatId || turn.chatId === chatId),
    );
    if (reply) {
      lastRepliedIndex = i;
      lastReplyStartedAt = reply.startedAt;
      break;
    }
  }
  const entries: string[] = [];
  if (lastRepliedIndex >= 0) {
    if (lastReplyStartedAt !== undefined) {
      for (let i = 0; i < lastRepliedIndex; i += 1) {
        for (const turn of messages[i].turns) {
          if (
            turn.botId !== memberBotId &&
            turn.status === "done" &&
            turn.text.trim() &&
            turn.endedAt !== undefined &&
            turn.endedAt > lastReplyStartedAt
          ) {
            entries.push(`[${turn.botName}]: ${turn.text.trim()}`);
          }
        }
      }
    }
    for (const turn of messages[lastRepliedIndex].turns) {
      if (turn.botId !== memberBotId && turn.status === "done" && turn.text.trim()) {
        entries.push(`[${turn.botName}]: ${turn.text.trim()}`);
      }
    }
  }
  for (let i = lastRepliedIndex + 1; i < messages.length; i += 1) {
    const msg = messages[i];
    const author = msg.author.kind === "owner" ? "Пользователь" : msg.author.botName;
    if (msg.text.trim()) entries.push(`[${author}]: ${msg.text.trim()}`);
    for (const turn of msg.turns) {
      if (turn.status === "done" && turn.text.trim()) {
        entries.push(`[${turn.botName}]: ${turn.text.trim()}`);
      }
    }
  }
  if (entries.length === 0) return "";

  const kept: string[] = [];
  let total = 0;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    const separator = kept.length > 0 ? 2 : 0;
    if (total + entry.length + separator <= maxChars) {
      kept.push(entry);
      total += entry.length + separator;
    } else if (kept.length === 0) {
      kept.push(`…${entry.slice(-Math.max(0, maxChars - 1))}`);
      break;
    } else {
      break;
    }
  }
  kept.reverse();
  return kept.join("\n\n");
}
