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
  it("groups bot Home Chat under its bot entry without duplicating it under the source role", () => {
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
    expect(groups.botEntries).toHaveLength(1);
    expect(groups.botEntries[0].bot.id).toBe(bot.id);
    expect(groups.botEntries[0].homeChat?.chat).toBe("home-chat-1");
    expect(groups.roleEntries).toHaveLength(1);
    expect(groups.roleEntries[0].chats.map((c) => c.chat)).toEqual(["role-chat-1"]);
    expect(groups.deletedRoleGroups).toEqual([]);
    expect(groups.plainChats.map((c) => c.chat)).toEqual(["plain-chat-1"]);
  });

  it("filters bots by query", () => {
    const groups = buildRolePanelGroups([reviewerRole], [], "релиз", [bot]);
    expect(groups.botEntries.map((entry) => entry.bot.id)).toEqual([bot.id]);
    expect(groups.roleEntries).toEqual([]);
  });

  it("hides duplicate empty role entry when the role has a bot in the same project", () => {
    const groups = buildRolePanelGroups([reviewerRole], [], "", [bot]);
    expect(groups.botEntries.map((entry) => entry.bot.id)).toEqual([bot.id]);
    expect(groups.roleEntries).toEqual([]);
  });
});
