import { describe, expect, it } from "vite-plus/test";
import { buildRolePanelGroups } from "../modules/workspace/lib/roles-panel.ts";

const reviewerRole = {
  id: "reviewer",
  name: "Ревьюер",
  kind: "chat",
  agent: "projector",
  selection: {},
  inherited: false,
  source: "global",
};

const bot = {
  id: "bot-abcdef123456",
  name: "Релиз-бот",
  agent: "projector",
  projectId: "p1",
  homeChatId: "home-chat-1",
  role: {
    roleId: "reviewer",
    botId: "bot-abcdef123456",
    name: "Релиз-бот",
    displayName: "Релиз-бот",
    selection: {},
  },
  createdAt: 1,
  updatedAt: 1,
};

describe("buildRolePanelGroups", () => {
  it("attaches a role's bot inside the role entry without duplicating a top-level bot row", () => {
    const chats = [
      {
        chat: "home-chat-1",
        title: "Утренний отчёт",
        backend: "projector",
        updatedAt: "2026-12-17T10:00:00.000Z",
        role: bot.role,
      },
      {
        chat: "role-chat-1",
        title: "Разовое ревью PR",
        backend: "projector",
        updatedAt: "2026-12-17T11:00:00.000Z",
        role: { roleId: "reviewer", name: "Ревьюер", selection: {} },
      },
      {
        chat: "plain-chat-1",
        title: "Обычный чат",
        backend: "projector",
        updatedAt: "2026-12-17T12:00:00.000Z",
      },
    ];

    const groups = buildRolePanelGroups([reviewerRole], chats, "", [bot]);
    expect(groups.botEntries).toEqual([]);
    expect(groups.roleEntries).toHaveLength(1);
    expect(groups.roleEntries[0].bots.map((entry) => entry.bot.id)).toEqual([bot.id]);
    expect(groups.roleEntries[0].bots[0].homeChat?.chat).toBe("home-chat-1");
    expect(groups.roleEntries[0].chats.map((c) => c.chat)).toEqual(["role-chat-1"]);
    expect(groups.deletedRoleGroups).toEqual([]);
    expect(groups.plainChats.map((c) => c.chat)).toEqual(["plain-chat-1"]);
  });

  it("filters role-linked bots by query and keeps orphan bots at the top level", () => {
    const orphan = {
      ...bot,
      id: "bot-111111111111",
      name: "Сирота",
      role: {
        ...bot.role,
        name: "Сирота",
        displayName: "Сирота",
        roleId: "deleted-role",
        botId: "bot-111111111111",
      },
    };
    const groups = buildRolePanelGroups([reviewerRole], [], "релиз", [bot, orphan]);
    expect(groups.botEntries).toEqual([]);
    expect(groups.roleEntries).toHaveLength(1);
    expect(groups.roleEntries[0].bots.map((entry) => entry.bot.id)).toEqual([bot.id]);

    const all = buildRolePanelGroups([reviewerRole], [], "", [bot, orphan]);
    expect(all.botEntries.map((entry) => entry.bot.id)).toEqual([orphan.id]);
    expect(all.roleEntries[0].bots.map((entry) => entry.bot.id)).toEqual([bot.id]);
  });
});
