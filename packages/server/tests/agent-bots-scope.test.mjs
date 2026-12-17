import "../../../tests/helpers/builtins.mjs";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  closeHistoryStore,
  moveProjectChat,
  readAgentHistory,
  withCommandOverlay,
  writeAgentHistory,
} from "../modules/agent/index.ts";
import {
  createBot,
  deleteBot,
  ensureBotWorkspace,
  updateBot,
} from "../modules/agent-bots/index.ts";
import {
  closeRoutineStore,
  createBotItemService,
  listBotItemsService,
  moveBotItemRecords,
} from "../modules/agent-routines/index.ts";

let directory;
let previous;

beforeEach(async () => {
  previous = process.env.XDG_DATA_HOME;
  directory = await mkdtemp(join(tmpdir(), "projector-bot-scope-"));
  process.env.XDG_DATA_HOME = directory;
});

afterEach(async () => {
  closeHistoryStore();
  closeRoutineStore();
  if (previous === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = previous;
  await rm(directory, { recursive: true, force: true });
});

const role = (roleId = "reviewer") => ({ roleId, name: "Ревьюер", selection: { model: "test" } });

describe("universal bot scope", () => {
  it("keeps the items of a universal bot and moves them with its scope", async () => {
    const bot = await createBot("Координатор", "projector", undefined, role());
    const item = await createBotItemService(bot.id, { title: "Сводка по проектам" });
    expect(item).toMatchObject({ botId: bot.id, projectId: "" });
    expect((await listBotItemsService(bot.id)).map((entry) => entry.id)).toEqual([item.id]);

    moveBotItemRecords(bot.id, "project-1");
    expect((await listBotItemsService(bot.id))[0].projectId).toBe("project-1");
  });

  it("does not move a bot to a scope its catalog role already holds", async () => {
    const universal = await createBot("Ревьюер", "projector", undefined, role());
    const scoped = await createBot("Ревьюер", "projector", "project-1", role());
    await expect(updateBot(scoped.id, { projectId: null })).rejects.toThrow("универсальный");
    await expect(updateBot(universal.id, { projectId: "project-1" })).rejects.toThrow(
      "в этом проекте",
    );
    expect((await updateBot(universal.id, { projectId: "project-2" })).projectId).toBe("project-2");
    // A bot made straight from an agent owns its role id: no clash between such bots.
    const own = await createBot("Свой", "projector", "project-1", role("bot"));
    await createBot("Свой 2", "projector", undefined, role("bot"));
    expect((await updateBot(own.id, { projectId: null })).projectId).toBeUndefined();
  });

  it("moves the Home Chat history to the new scope and cuts the native session", async () => {
    const turns = [
      { id: "u1", role: "user", text: "Привет", at: 1, tools: [] },
      {
        id: "a1",
        role: "assistant",
        text: "Здравствуйте",
        at: 2,
        tools: [],
        session: { backend: "codex", id: "native-1" },
      },
    ];
    await writeAgentHistory("codex:project-1:home", turns, {
      project: "project-1",
      backend: "codex",
    });
    await writeAgentHistory("projector:project-1:other", turns, {
      project: "project-1",
      backend: "projector",
    });

    expect(moveProjectChat("home", "project-1", "")).toBe(1);
    expect(await readAgentHistory("codex:project-1:home")).toEqual([]);
    const moved = await readAgentHistory("codex::home");
    expect(moved.map((turn) => turn.id)).toEqual(["u1", "a1"]);
    expect(moved[1]).toMatchObject({ detached: true, session: { id: "native-1" } });
    expect((await readAgentHistory("projector:project-1:other")).length).toBe(2);

    expect(moveProjectChat("home", "", "project-2")).toBe(1);
    expect((await readAgentHistory("codex:project-2:home")).length).toBe(2);
  });

  it("keeps the bot workspace when the bot is deleted", async () => {
    const bot = await createBot("Координатор", "projector", undefined, role());
    const workspace = await ensureBotWorkspace(bot.id);
    await writeFile(join(workspace, "notes.md"), "итог\n");
    await mkdir(join(directory, "projector", "agent", "bots", bot.id), { recursive: true });
    await deleteBot(bot.id);
    expect((await stat(join(workspace, "notes.md"))).isFile()).toBe(true);
    expect(await readdir(join(directory, "projector", "agent", "bots", bot.id))).toEqual([
      "workspace",
    ]);
  });
});

describe("command overlay", () => {
  const overlay = {
    scopes: new Set(["bot:b"]),
    commands: async (request) =>
      request.operation === "list"
        ? {
            scopes: [{ id: "bot:b" }],
            commands: [{ id: "ide.agent.job.start", scope: "bot:b" }],
          }
        : { served: "bot", command: request.command },
  };
  const page = async (request) =>
    request.operation === "list"
      ? {
          scopes: [{ id: "workbench" }],
          commands: [
            { id: "ide.agent.job.start", scope: "workbench" },
            { id: "ide.workbench.open", scope: "workbench" },
          ],
        }
      : { served: "page", command: request.command };

  it("lists the overlay first and routes calls by scope", async () => {
    const commands = withCommandOverlay(overlay, page);
    const list = await commands({ operation: "list" });
    expect(list.commands.map((command) => `${command.scope}/${command.id}`)).toEqual([
      "bot:b/ide.agent.job.start",
      "workbench/ide.workbench.open",
    ]);
    expect(
      await commands({ operation: "execute", scope: "bot:b", command: "ide.agent.job.start" }),
    ).toMatchObject({ served: "bot" });
    expect(
      await commands({ operation: "execute", scope: "workbench", command: "ide.workbench.open" }),
    ).toMatchObject({ served: "page" });
    expect(
      await withCommandOverlay(overlay)({ operation: "execute", scope: "x", command: "c" }),
    ).toMatchObject({ served: "bot" });
  });
});
