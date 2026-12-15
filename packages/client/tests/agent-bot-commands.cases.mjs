import { afterEach, expect, test, vi } from "vite-plus/test";
import { registerBuiltinClientAgents } from "../app/agents.ts";
import { registerBotCommands } from "../modules/agent/model/bot-commands.ts";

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
      if (href === "/api/agent/bots") return reply({ bots: [bot] });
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
