import "../../../tests/helpers/builtins.mjs";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vite-plus/test";

const root = await mkdtemp(join(tmpdir(), "projector-bot-scope-api-"));
const work = join(root, "work");
process.env.XDG_DATA_HOME = join(root, "data");
await mkdir(join(root, "data", "projector"), { recursive: true });
await mkdir(work, { recursive: true });
await writeFile(
  join(root, "data", "projector", "projects.json"),
  JSON.stringify({ projects: [{ id: "p1", name: "work", path: work, commands: [] }] }),
);

const { closeHistoryStore, readAgentHistory, writeAgentHistory } =
  await import("../modules/agent/index.ts");
const { createBot } = await import("../modules/agent-bots/index.ts");
const { closeRoutineStore, createBotItemService, listBotItemsService } =
  await import("../modules/agent-routines/index.ts");

const { handleApi } = await import("../app/api.ts");
const server = createServer((req, res) => void handleApi(req, res));
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;

afterAll(async () => {
  server.closeAllConnections();
  server.close();
  closeRoutineStore();
  closeHistoryStore();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const put = async (path, body) => {
  const response = await fetch(`${base}${path}`, {
    method: "PUT",
    headers: { Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
};

test("a bot of a project role cannot become universal", async () => {
  const bot = await createBot("Ревьюер", "projector", "p1", {
    roleId: "project-only",
    name: "Ревьюер",
    selection: {},
    prompt: "Из .projector/roles.json",
  });
  const response = await put(`/api/agent/bots/${bot.id}`, { projectId: null });
  expect(response.status).toBe(400);
  expect(response.data.error).toContain("Роль проекта");
});

test("switching scope moves the Home Chat and the items of the bot", async () => {
  const bot = await createBot("Координатор", "projector", "p1", {
    roleId: "bot",
    name: "Координатор",
    selection: {},
  });
  await writeAgentHistory(
    `projector:p1:${bot.homeChatId}`,
    [{ id: "u1", role: "user", text: "Сводка", at: 1, tools: [] }],
    { project: "p1", backend: "projector" },
  );
  await createBotItemService(bot.id, { title: "Сводка" });

  const response = await put(`/api/agent/bots/${bot.id}`, { projectId: null });
  expect(response.status).toBe(200);
  expect(response.data.bot.projectId).toBeUndefined();
  expect(await readAgentHistory(`projector:p1:${bot.homeChatId}`)).toEqual([]);
  expect((await readAgentHistory(`projector::${bot.homeChatId}`)).map((turn) => turn.id)).toEqual([
    "u1",
  ]);
  expect((await listBotItemsService(bot.id))[0].projectId).toBe("");

  expect((await put(`/api/agent/bots/${bot.id}`, { projectId: 5 })).status).toBe(400);
  expect((await put(`/api/agent/bots/${bot.id}`, { projectId: "missing" })).status).toBe(400);
});
