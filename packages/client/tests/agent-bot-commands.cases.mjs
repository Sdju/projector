import { afterEach, expect, test, vi } from "vite-plus/test";
import { registerBuiltinClientAgents } from "../app/agents.ts";
import { registerBotCommands } from "../modules/agent/model/bot-commands.ts";
import { appSettingsSection } from "../modules/settings/index.ts";

registerBuiltinClientAgents();

const commands = new Map();
const opened = [];
registerBotCommands(
  (id, _title, run, _enabled, _requires, meta) => commands.set(id, { run, meta }),
  "p1",
  { executeCommand: async (...args) => opened.push(args) },
);

const bot = {
  id: "bot-abcdef123456",
  name: "Reviewer",
  agent: "projector",
  projectId: "p1",
  homeChatId: "home-chat-1",
  role: {
    roleId: "role-g",
    botId: "bot-abcdef123456",
    name: "Reviewer",
    displayName: "Reviewer",
    selection: {},
  },
  createdAt: 1,
  updatedAt: 1,
};
const reply = (body, ok = true) => ({ ok, json: async () => body });

function stubApi() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init) => {
      const href = String(url);
      if (href === "/api/agent/bots" && !init?.method) return reply({ bots: [bot] });
      if (href === "/api/agent/bots" && init?.method === "POST") {
        const input = JSON.parse(init.body);
        const created = { ...bot, name: input.name, projectId: input.projectId };
        return reply({ bot: created, bots: [created] });
      }
      if (href === "/api/agent/roles")
        return reply({
          roles: [
            {
              id: "role-g",
              name: "Reviewer",
              kind: "chat",
              agent: "projector",
              selection: {},
              inherited: false,
            },
          ],
          file: "/tmp/roles.json",
        });
      if (href.includes("/api/agent/project-roles")) return reply({ roles: [], trusted: false });
      if (href === `/api/agent/bots/${bot.id}` && init?.method === "PUT") {
        const renamed = { ...bot, name: JSON.parse(init.body).name };
        return reply({ bot: renamed, bots: [renamed] });
      }
      if (href === `/api/agent/bots/${bot.id}` && init?.method === "DELETE")
        return reply({ bots: [] });
      if (href === `/api/agent/bots/${bot.id}/memory`) {
        if (init?.method === "PUT") return reply({ text: JSON.parse(init.body).text });
        if (init?.method === "DELETE") return reply({ text: "" });
        return reply({ text: "Check the diff" });
      }
      return reply({}, false);
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  opened.length = 0;
  appSettingsSection.value = "interface";
});

test("bot commands have model-facing descriptions", () => {
  for (const { meta } of commands.values()) expect(meta.description.length).toBeGreaterThan(20);
});

test("open reuses the bot Home Chat and its role snapshot", async () => {
  stubApi();
  const result = await commands.get("ide.agent.bot.open").run({ bot: bot.id });
  expect(result).toMatchObject({ bot: bot.id, chatId: "home-chat-1" });
  expect(opened[0][0]).toBe("ide.workbench.agent.open");
  expect(opened[0][1]).toMatchObject({ chatId: "home-chat-1", title: "Reviewer" });
  expect(JSON.parse(opened[0][1].role).botId).toBe(bot.id);
});

test("create is available in the project command catalog", async () => {
  stubApi();
  expect(commands.has("ide.agent.bot.create")).toBe(true);
  const created = await commands
    .get("ide.agent.bot.create")
    .run({ name: "New reviewer", role: "role-g" });
  expect(created).toMatchObject({ name: "New reviewer", projectId: "p1" });
});

test("rename, edit and delete operate on a saved bot", async () => {
  stubApi();
  expect(
    await commands.get("ide.agent.bot.rename").run({ bot: bot.id, name: "Lead reviewer" }),
  ).toMatchObject({ name: "Lead reviewer" });
  expect(await commands.get("ide.agent.bot.edit").run({ bot: bot.id })).toMatchObject({
    bot: bot.id,
    section: `agent-bot:${bot.id}`,
  });
  expect(opened.at(-1)).toEqual(["ide.workbench.settings.open", undefined, { scope: "editor:p1" }]);
  expect(await commands.get("ide.agent.bot.delete").run({ bot: bot.id })).toEqual({
    bot: bot.id,
    deleted: true,
  });
});

test("memory commands read, replace and forget notes", async () => {
  stubApi();
  expect(await commands.get("ide.agent.bot.memory.read").run({ bot: bot.id })).toEqual({
    bot: bot.id,
    text: "Check the diff",
  });
  expect(
    await commands.get("ide.agent.bot.memory.write").run({ bot: bot.id, text: "Be concise" }),
  ).toEqual({ bot: bot.id, text: "Be concise" });
  expect(
    await commands.get("ide.agent.bot.memory.forget").run({ bot: bot.id, fact: "Be concise" }),
  ).toEqual({ bot: bot.id, text: "" });
});
