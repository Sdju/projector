import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";
import type { AgentRecentChat } from "../../agent-core/index.ts";
import type { ChatRoleListItem } from "../../agent-roles/index.ts";
import { clientAgentByBackend } from "../../agents-integration/catalog/index.ts";
import {
  roleDisplayName,
  type AgentRoleAvatar,
} from "@ai-projector/core/modules/agent-role/index.ts";

export interface BotPanelEntry {
  bot: AgentBot;
  agent: ReturnType<typeof clientAgentByBackend>;
  homeChat?: AgentRecentChat;
  chats: AgentRecentChat[];
  totalChats: number;
}

export interface RolePanelEntry {
  role: ChatRoleListItem;
  agent: ReturnType<typeof clientAgentByBackend>;
  title: string;
  chats: AgentRecentChat[];
  totalChats: number;
}

export interface DeletedRoleGroup {
  roleId: string;
  title: string;
  name: string;
  avatar?: AgentRoleAvatar;
  chats: AgentRecentChat[];
}

export interface RolePanelGroups {
  botEntries: BotPanelEntry[];
  roleEntries: RolePanelEntry[];
  deletedRoleGroups: DeletedRoleGroup[];
  plainChats: AgentRecentChat[];
}

function chatsByRole(chats: readonly AgentRecentChat[]): Map<string, AgentRecentChat[]> {
  const map = new Map<string, AgentRecentChat[]>();
  for (const chat of chats) {
    const key = chat.role?.roleId ?? "";
    const list = map.get(key) ?? [];
    list.push(chat);
    map.set(key, list);
  }
  return map;
}

/** Bot groups, role groups, deleted-role history and chats without a role filtered by the sidebar query. */
export function buildRolePanelGroups(
  roles: readonly ChatRoleListItem[],
  recentChats: readonly AgentRecentChat[],
  query: string,
  bots: readonly AgentBot[] = [],
): RolePanelGroups {
  const q = query.trim().toLocaleLowerCase();
  const botById = new Map(bots.map((bot) => [bot.id, bot]));
  const botByHomeChat = new Map(bots.map((bot) => [bot.homeChatId, bot]));
  const chatsByBot = new Map<string, AgentRecentChat[]>();
  const nonBotChats: AgentRecentChat[] = [];

  for (const chat of recentChats) {
    const owner =
      (chat.role?.botId ? botById.get(chat.role.botId) : undefined) ?? botByHomeChat.get(chat.chat);
    if (owner) {
      const list = chatsByBot.get(owner.id) ?? [];
      list.push(chat);
      chatsByBot.set(owner.id, list);
    } else {
      nonBotChats.push(chat);
    }
  }

  const botEntries = bots.flatMap((bot): BotPanelEntry[] => {
    const agent = clientAgentByBackend(bot.agent);
    const allChats = chatsByBot.get(bot.id) ?? [];
    const homeChat = allChats.find((chat) => chat.chat === bot.homeChatId) ?? allChats[0];
    const botMatches =
      !q ||
      bot.name.toLocaleLowerCase().includes(q) ||
      bot.role.name.toLocaleLowerCase().includes(q);
    const chats =
      q && !botMatches
        ? allChats.filter((chat) => chat.title.toLocaleLowerCase().includes(q))
        : allChats;
    if (!botMatches && chats.length === 0) return [];
    return [{ bot, agent, homeChat, chats, totalChats: allChats.length }];
  });

  const byRole = chatsByRole(nonBotChats);
  const botRoleIds = new Set(bots.map((bot) => bot.role.roleId));

  const roleEntries = roles.flatMap((role): RolePanelEntry[] => {
    const agent = clientAgentByBackend(role.agent);
    const title = roleDisplayName(role);
    const allChats = byRole.get(role.id) ?? [];
    if (botRoleIds.has(role.id) && allChats.length === 0) return [];
    const roleMatches =
      !q ||
      title.toLocaleLowerCase().includes(q) ||
      role.name.toLocaleLowerCase().includes(q) ||
      (role.description ?? "").toLocaleLowerCase().includes(q);
    const chats =
      q && !roleMatches
        ? allChats.filter((chat) => chat.title.toLocaleLowerCase().includes(q))
        : allChats;
    if (!roleMatches && chats.length === 0) return [];
    return [{ role, agent, title, chats, totalChats: allChats.length }];
  });

  const activeIds = new Set(roles.map((role) => role.id));
  const deleted = new Map<string, DeletedRoleGroup>();
  for (const chat of nonBotChats) {
    if (!chat.role || activeIds.has(chat.role.roleId)) continue;
    const existing = deleted.get(chat.role.roleId);
    if (existing) {
      existing.chats.push(chat);
    } else {
      deleted.set(chat.role.roleId, {
        roleId: chat.role.roleId,
        title: roleDisplayName(chat.role),
        name: chat.role.name,
        avatar: chat.role.avatar,
        chats: [chat],
      });
    }
  }
  const deletedRoleGroups = [...deleted.values()]
    .map((group) => ({
      ...group,
      chats: q
        ? group.chats.filter(
            (chat) =>
              chat.title.toLocaleLowerCase().includes(q) ||
              group.title.toLocaleLowerCase().includes(q),
          )
        : group.chats,
    }))
    .filter((group) => group.chats.length > 0);

  const plainAll = byRole.get("") ?? [];
  const plainChats = q
    ? plainAll.filter((chat) => chat.title.toLocaleLowerCase().includes(q))
    : plainAll;

  return { botEntries, roleEntries, deletedRoleGroups, plainChats };
}

export function roleChatTime(iso: string, now = Date.now()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffMs = now - date.getTime();
  const min = Math.floor(diffMs / 60_000);
  if (min < 1) return "сейчас";
  if (min < 60) return `${min} мин`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} ч`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} д`;
  return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}
