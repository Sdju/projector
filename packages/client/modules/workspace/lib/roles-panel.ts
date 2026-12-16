import type { AgentRecentChat } from "../../agent-core/index.ts";
import type { ChatRoleListItem } from "../../agent-roles/index.ts";
import { clientAgentByBackend } from "../../agents-integration/catalog/index.ts";
import {
  roleDisplayName,
  type AgentRoleAvatar,
} from "@ai-projector/core/modules/agent-role/index.ts";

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

/** Role groups, deleted-role history and chats without a role filtered by the sidebar query. */
export function buildRolePanelGroups(
  roles: readonly ChatRoleListItem[],
  recentChats: readonly AgentRecentChat[],
  query: string,
): RolePanelGroups {
  const byRole = chatsByRole(recentChats);
  const q = query.trim().toLocaleLowerCase();

  const roleEntries = roles.flatMap((role): RolePanelEntry[] => {
    const agent = clientAgentByBackend(role.agent);
    const title = roleDisplayName(role);
    const allChats = byRole.get(role.id) ?? [];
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
  for (const chat of recentChats) {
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

  return { roleEntries, deletedRoleGroups, plainChats };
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
