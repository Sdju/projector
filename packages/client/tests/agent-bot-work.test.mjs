import { afterEach, expect, test, vi } from "vite-plus/test";
import {
  inboxBotItem,
  inboxHref,
  inboxNotices,
  isItemAttention,
  markInboxItemRead,
} from "../modules/agent/modules/jobs/model/inbox.ts";
import { registerBotWorkCommands } from "../modules/agent/model/bot-work-commands.ts";

const source = (id = "", name = "Это устройство", current = true) => ({
  id,
  name,
  base: current ? "" : `/api/devices/${id}`,
  current,
});
const project = { id: "p1", name: "Projector", path: "/work/projector" };
const now = Date.now();
const item = (extra = {}) => ({
  id: "item-abcdef123456",
  botId: "bot-abcdef123456",
  projectId: "p1",
  chat: "home-1",
  title: "Довести PR",
  doneMeans: "CI зелёный",
  status: "needs-user",
  links: [{ kind: "job", id: "abcdef123456" }],
  question: "Вливать?",
  questions: [],
  comments: [],
  revision: 3,
  createdAt: now - 1000,
  updatedAt: now,
  finishedAt: null,
  botName: "Работник",
  ...extra,
});

const commands = new Map();
registerBotWorkCommands((id, _title, run, _enabled, _requires, meta) => {
  commands.set(id, { run, meta });
}, "p1");

const bot = {
  id: "bot-abcdef123456",
  name: "Работник",
  agent: "projector",
  projectId: "p1",
  homeChatId: "home-1",
  role: {
    roleId: "role-g",
    botId: "bot-abcdef123456",
    name: "Worker",
    displayName: "Работник",
    selection: {},
  },
  createdAt: 1,
  updatedAt: 1,
};
const reply = (body, ok = true) => ({ ok, json: async () => body });

afterEach(() => vi.unstubAllGlobals());

test("a bot item needs-user becomes an inbox row that answers from the work center", () => {
  const local = inboxBotItem(source(), item(), [project]);
  expect(local).toMatchObject({
    kind: "item",
    id: "item-abcdef123456",
    botId: "bot-abcdef123456",
    projectName: "Projector",
    agent: "Работник",
    topic: "Довести PR",
    status: "needs-user",
    category: "attention",
  });
  expect(inboxHref(local, [source()])).toBe("/projects/work/projector?bot=bot-abcdef123456");
  const remote = inboxBotItem(source("laptop", "Laptop", false), item(), [project]);
  const sources = [source(), source("laptop", "Laptop", false)];
  expect(inboxHref(remote, sources)).toBe(
    "/devices/laptop/projects/work/projector?bot=bot-abcdef123456",
  );
  expect(isItemAttention(local)).toBe(true);
  markInboxItemRead(local);
  expect(isItemAttention(local)).toBe(true);

  const known = new Map();
  expect(inboxNotices(known, [local], false)).toMatchObject([
    {
      key: "|item|item-abcdef123456",
      title: "Работник ждёт вашего ответа",
      body: "Вливать?",
    },
  ]);

  const done = inboxBotItem(source(), item({ status: "done", finishedAt: now }), [project]);
  expect(done).toMatchObject({ category: "finished", status: "done" });
  expect(inboxNotices(known, [done], false)).toMatchObject([
    { title: "Работник завершил обязательство", body: "Вливать?" },
  ]);

  const globalItem = inboxBotItem(source(), item({ projectId: "" }), [project]);
  expect(globalItem.projectName).toBe("Универсальный бот");
  expect(inboxHref(globalItem, [source()])).toMatch(/\?bot=bot-/);
  expect(inboxHref(inboxBotItem(source(), item({ projectId: "" }), []), [source()])).toBe(
    undefined,
  );
});

test("bot work commands cover items, waits, answers and pause with model descriptions", async () => {
  const created = item();
  const waits = [
    {
      id: "wait-abcdef123456",
      botId: bot.id,
      kind: "reminder",
      prompt: "Проверь CI",
      fireAt: now + 60_000,
      itemId: null,
      status: "pending",
      error: null,
      resultPreview: null,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      endedAt: null,
      chatId: "home-1",
      agentRunId: null,
      userTurnId: null,
      assistantTurnId: null,
    },
  ];
  const urls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init = {}) => {
      const href = String(url);
      urls.push([init.method || "GET", href]);
      if (href === "/api/agent/bots") return reply({ bots: [bot] });
      if (href === `/api/agent/bots/${bot.id}` && init.method === "PUT") {
        const input = JSON.parse(init.body);
        return reply({ bot: { ...bot, ...(input.paused ? { paused: true } : {}) }, bots: [bot] });
      }
      if (href === `/api/agent/bots/${bot.id}/items` && !init.method)
        return reply({ items: [created] });
      if (href === `/api/agent/bots/${bot.id}/items` && init.method === "POST") {
        const input = JSON.parse(init.body);
        return reply({ item: { ...created, ...input }, items: [created] });
      }
      if (href === `/api/agent/bots/${bot.id}/items/${created.id}` && init.method === "PUT") {
        const input = JSON.parse(init.body);
        return reply({ item: { ...created, ...input }, items: [created] });
      }
      if (href === `/api/agent/bots/${bot.id}/items/${created.id}` && init.method === "DELETE")
        return reply({ items: [] });
      if (href === `/api/agent/bots/${bot.id}/items/${created.id}/comments`)
        return reply({
          item: { ...created, comments: [{ id: "c", at: now, author: "user", text: "ok" }] },
        });
      if (href === `/api/agent/bots/${bot.id}/items/${created.id}/answer`)
        return reply({ item: { ...created, status: "working", question: null } });
      if (href === `/api/agent/bots/${bot.id}/waits` && !init.method) return reply({ waits });
      if (href === `/api/agent/bots/${bot.id}/waits` && init.method === "POST") {
        const input = JSON.parse(init.body);
        return reply({ wait: { ...waits[0], ...input }, waits });
      }
      if (href === `/api/agent/bots/${bot.id}/waits/${waits[0].id}/cancel`)
        return reply({ wait: { ...waits[0], status: "canceled" }, waits });
      return reply({ error: href }, false);
    }),
  );

  for (const id of [
    "ide.agent.bot.items.list",
    "ide.agent.bot.item.get",
    "ide.agent.bot.item.create",
    "ide.agent.bot.item.update",
    "ide.agent.bot.item.comment",
    "ide.agent.bot.item.answer",
    "ide.agent.bot.item.delete",
    "ide.agent.bot.waits.list",
    "ide.agent.bot.wait.create",
    "ide.agent.bot.reminder.create",
    "ide.agent.bot.wait.cancel",
    "ide.agent.bot.pause",
    "ide.agent.bot.resume",
  ]) {
    expect(commands.has(id)).toBe(true);
    expect(commands.get(id).meta.description.length).toBeGreaterThan(20);
  }

  expect(await commands.get("ide.agent.bot.items.list").run({ bot: bot.id })).toMatchObject({
    bot: bot.id,
    items: [created],
  });
  expect(
    await commands.get("ide.agent.bot.item.create").run({
      bot: bot.id,
      title: "Новое",
      doneMeans: "готово",
    }),
  ).toMatchObject({ title: "Новое" });
  expect(
    await commands.get("ide.agent.bot.item.update").run({
      bot: bot.id,
      item: created.id,
      status: "waiting",
    }),
  ).toMatchObject({ status: "waiting" });
  expect(
    (
      await commands
        .get("ide.agent.bot.item.comment")
        .run({ bot: bot.id, item: created.id, text: "ok" })
    ).comments,
  ).toHaveLength(1);
  expect(
    (
      await commands.get("ide.agent.bot.item.answer").run({
        bot: bot.id,
        item: created.id,
        text: "Да",
      })
    ).status,
  ).toBe("working");
  expect(
    await commands.get("ide.agent.bot.item.delete").run({ bot: bot.id, item: created.id }),
  ).toEqual({ bot: bot.id, item: created.id, deleted: true });
  expect(await commands.get("ide.agent.bot.waits.list").run({ bot: bot.id })).toMatchObject({
    waits,
  });
  const wait = await commands.get("ide.agent.bot.reminder.create").run({
    bot: bot.id,
    prompt: "Проверь CI",
    minutes: 1,
  });
  expect(wait).toMatchObject({ kind: "reminder", prompt: "Проверь CI" });
  expect(
    (await commands.get("ide.agent.bot.wait.cancel").run({ bot: bot.id, wait: waits[0].id }))
      .status,
  ).toBe("canceled");
  expect((await commands.get("ide.agent.bot.pause").run({ bot: bot.id })).paused).toBe(true);
  expect(await commands.get("ide.agent.bot.resume").run({ bot: bot.id })).not.toHaveProperty(
    "paused",
  );
  expect(urls.some(([method, href]) => method === "POST" && href.endsWith("/answer"))).toBe(true);
});
