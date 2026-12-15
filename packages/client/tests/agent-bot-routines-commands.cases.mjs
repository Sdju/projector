import { afterEach, expect, test, vi } from "vite-plus/test";
import { registerBuiltinClientAgents } from "../app/agents.ts";
import { registerBotCommands } from "../modules/agent/model/bot-commands.ts";

registerBuiltinClientAgents();

const commands = new Map();
registerBotCommands(
  (id, _title, run, _enabled, _requires, meta) => commands.set(id, { run, meta }),
  "p1",
  { executeCommand: async () => undefined },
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
const routine = {
  id: "routine-abcdef123456",
  botId: bot.id,
  name: "Morning brief",
  prompt: "Summarize changes",
  schedule: { type: "interval", everyMs: 60000 },
  enabled: true,
  nextRunAt: 1000,
  lastRunAt: null,
  lastStatus: "never",
  lastError: null,
  lastRunId: null,
  consecutiveFailures: 0,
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
      if (href === `/api/agent/bots/${bot.id}/routines` && !init?.method)
        return reply({ routines: [routine] });
      if (href === `/api/agent/bots/${bot.id}/routines` && init?.method === "POST") {
        const input = JSON.parse(init.body);
        return reply({ routine: { ...routine, ...input }, routines: [routine] });
      }
      if (href === `/api/agent/bots/${bot.id}/routines/${routine.id}` && init?.method === "PUT") {
        const input = JSON.parse(init.body);
        return reply({ routine: { ...routine, ...input }, routines: [routine] });
      }
      if (href === `/api/agent/bots/${bot.id}/routines/${routine.id}` && init?.method === "DELETE")
        return reply({ routines: [] });
      if (href === `/api/agent/bots/${bot.id}/routines/${routine.id}/pause`)
        return reply({ routine: { ...routine, enabled: false }, routines: [routine] });
      if (href === `/api/agent/bots/${bot.id}/routines/${routine.id}/resume`)
        return reply({ routine: { ...routine, enabled: true }, routines: [routine] });
      if (href === `/api/agent/bots/${bot.id}/routines/${routine.id}/run`)
        return reply({
          run: { id: "run-1", routineId: routine.id, status: "queued" },
          routines: [routine],
        });
      if (href.startsWith(`/api/agent/bots/${bot.id}/activity`))
        return reply({
          activity: [{ ...routine, id: "run-1", kind: "routine", status: "succeeded" }],
        });
      if (href === `/api/agent/bots/${bot.id}` && !init?.method) return reply({ bots: [bot] });
      if (href === "/api/agent/bots" && init?.method === "POST") return reply({ bot, bots: [bot] });
      return reply({ error: href }, false);
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

test("bot routine commands call the routines API and expose metadata", async () => {
  stubApi();
  expect(commands.has("ide.agent.bot.routines.list")).toBe(true);
  expect(commands.has("ide.agent.bot.routine.create")).toBe(true);
  expect(commands.has("ide.agent.bot.routine.update")).toBe(true);
  expect(commands.has("ide.agent.bot.routine.delete")).toBe(true);
  expect(commands.has("ide.agent.bot.routine.pause")).toBe(true);
  expect(commands.has("ide.agent.bot.routine.resume")).toBe(true);
  expect(commands.has("ide.agent.bot.routine.run")).toBe(true);
  expect(commands.has("ide.agent.bot.activity.list")).toBe(true);

  expect(await commands.get("ide.agent.bot.routines.list").run({ bot: bot.id })).toMatchObject({
    bot: bot.id,
    routines: [routine],
  });
  const created = await commands.get("ide.agent.bot.routine.create").run({
    bot: bot.id,
    name: "Morning brief",
    prompt: "Summarize changes",
    schedule: { type: "interval", everyMs: 60000 },
  });
  expect(created).toMatchObject({ name: "Morning brief" });
  const updated = await commands.get("ide.agent.bot.routine.update").run({
    bot: bot.id,
    routine: routine.id,
    name: "Renamed",
  });
  expect(updated.name).toBe("Renamed");
  expect(
    (await commands.get("ide.agent.bot.routine.pause").run({ bot: bot.id, routine: routine.id }))
      .enabled,
  ).toBe(false);
  expect(
    (await commands.get("ide.agent.bot.routine.resume").run({ bot: bot.id, routine: routine.id }))
      .enabled,
  ).toBe(true);
  expect(
    (
      await commands.get("ide.agent.bot.routine.run").run({
        bot: bot.id,
        routine: routine.id,
        requestId: "r1",
      })
    ).status,
  ).toBe("queued");
  expect(
    (await commands.get("ide.agent.bot.activity.list").run({ bot: bot.id })).activity[0],
  ).toMatchObject({ kind: "routine", status: "succeeded" });
  expect(
    await commands.get("ide.agent.bot.routine.delete").run({ bot: bot.id, routine: routine.id }),
  ).toEqual({ bot: bot.id, routine: routine.id, deleted: true });
  expect(commands.get("ide.agent.bot.routines.list").meta.description).toContain("nextRunAt");
});
