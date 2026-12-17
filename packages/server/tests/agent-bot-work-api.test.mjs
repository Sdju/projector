import "../../../tests/helpers/builtins.mjs";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vite-plus/test";

const root = await mkdtemp(join(tmpdir(), "projector-bot-work-api-"));
const work = join(root, "work");
process.env.XDG_DATA_HOME = join(root, "data");
await mkdir(join(root, "data", "projector"), { recursive: true });
await mkdir(work, { recursive: true });
await writeFile(
  join(root, "data", "projector", "projects.json"),
  JSON.stringify({ projects: [{ id: "p1", name: "work", path: work, commands: [] }] }),
);

const { registerAgentBackend, unregisterAgentBackend, closeHistoryStore } =
  await import("../modules/agent/index.ts");
const { createBot } = await import("../modules/agent-bots/index.ts");
const { closeRoutineStore, tickRoutines, waitForRoutineRuns } =
  await import("../modules/agent-routines/index.ts");

registerAgentBackend({
  id: "fake-work-api",
  label: "Fake Work API",
  async run(options) {
    options.emit("session", { id: "sess-work-api", backend: "fake-work-api" });
    options.emit("text", { text: "API work answer" });
    options.emit("done", { text: "API work answer" });
  },
});

const bot = await createBot("API Worker", "fake-work-api", "p1", {
  roleId: "reviewer",
  name: "Worker",
  selection: {},
  prompt: "Work.",
});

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
  unregisterAgentBackend("fake-work-api");
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const json = async (method, path, body) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      Origin: base,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, data: await response.json() };
};

test("bot items API covers the item lifecycle, links and needs-user answers", async () => {
  const listed = await json("GET", `/api/agent/bots/${bot.id}/items`);
  expect(listed).toEqual({ status: 200, data: { items: [] } });

  const created = await json("POST", `/api/agent/bots/${bot.id}/items`, {
    title: "Довести PR",
    doneMeans: "CI зелёный",
    links: [
      { kind: "job", id: "abcdef123456" },
      { kind: "pr", url: "https://example.com/pr/1", label: "PR" },
      { kind: "workflow", id: "wf", runId: "run" },
    ],
    comment: "Старт",
  });
  expect(created.status).toBe(201);
  expect(created.data.item).toMatchObject({
    botId: bot.id,
    projectId: "p1",
    chat: bot.homeChatId,
    status: "planned",
    revision: 1,
    links: [
      { kind: "job", id: "abcdef123456" },
      { kind: "pr", url: "https://example.com/pr/1", label: "PR" },
      { kind: "workflow", id: "wf", runId: "run" },
    ],
  });
  const item = created.data.item;

  const bad = await json("POST", `/api/agent/bots/${bot.id}/items`, { title: " " });
  expect(bad.status).toBe(400);

  const updated = await json("PUT", `/api/agent/bots/${bot.id}/items/${item.id}`, {
    status: "working",
  });
  expect(updated.data.item).toMatchObject({ status: "working", revision: 2 });

  const commented = await json("POST", `/api/agent/bots/${bot.id}/items/${item.id}/comments`, {
    text: "Проверяю",
  });
  expect(commented.data.item.comments.at(-1)).toMatchObject({ author: "user", text: "Проверяю" });

  const asked = await json("PUT", `/api/agent/bots/${bot.id}/items/${item.id}`, {
    status: "needs-user",
    question: "Можно вливать?",
    questions: [
      {
        id: "merge",
        question: "Вливать?",
        options: [
          { id: "yes", label: "Да" },
          { id: "no", label: "Нет" },
        ],
        multiple: false,
      },
    ],
  });
  expect(asked.data.item).toMatchObject({ status: "needs-user", question: "Можно вливать?" });

  const all = await json("GET", "/api/agent/bot-items");
  expect(all.data.items.find((entry) => entry.id === item.id)).toMatchObject({
    status: "needs-user",
    botName: "API Worker",
  });
  const feed = await json("GET", "/api/agent/runs");
  expect(feed.data.items.find((entry) => entry.id === item.id)?.status).toBe("needs-user");

  const answered = await json("POST", `/api/agent/bots/${bot.id}/items/${item.id}/answer`, {
    text: "Да, вливай",
  });
  expect(answered.status).toBe(200);
  expect(answered.data.item).toMatchObject({ status: "working", question: null });
  expect(answered.data.item.comments.at(-1)?.text).toBe("Да, вливай");
  const repeated = await json("POST", `/api/agent/bots/${bot.id}/items/${item.id}/answer`, {
    text: "Ещё раз",
  });
  expect(repeated.status).toBe(409);
  await waitForRoutineRuns();
  await tickRoutines();

  const activity = await json("GET", `/api/agent/bots/${bot.id}/activity`);
  expect(activity.data.activity.some((entry) => entry.kind === "item")).toBe(true);

  const removed = await json("DELETE", `/api/agent/bots/${bot.id}/items/${item.id}`);
  expect(removed.status).toBe(200);
  expect(removed.data.deleted).toBe(true);
  const missing = await json("GET", `/api/agent/bots/${bot.id}/items/${item.id}`);
  expect(missing.status).toBe(404);
});

test("bot waits API creates idempotent one-shot reminders and cancels them", async () => {
  const created = await json("POST", `/api/agent/bots/${bot.id}/waits`, {
    kind: "reminder",
    prompt: "Напомни проверить CI",
    afterMs: 60_000,
    requestId: "ci-reminder",
  });
  expect(created.status).toBe(201);
  expect(created.data.wait).toMatchObject({
    botId: bot.id,
    kind: "reminder",
    prompt: "Напомни проверить CI",
    status: "pending",
  });
  const duplicate = await json("POST", `/api/agent/bots/${bot.id}/waits`, {
    kind: "reminder",
    prompt: "Другое",
    afterMs: 120_000,
    requestId: "ci-reminder",
  });
  expect(duplicate.data.wait.id).toBe(created.data.wait.id);

  const waits = await json("GET", `/api/agent/bots/${bot.id}/waits`);
  expect(waits.data.waits).toHaveLength(1);
  const canceled = await json(
    "POST",
    `/api/agent/bots/${bot.id}/waits/${created.data.wait.id}/cancel`,
  );
  expect(canceled.data.wait.status).toBe("canceled");
  const again = await json(
    "POST",
    `/api/agent/bots/${bot.id}/waits/${created.data.wait.id}/cancel`,
  );
  expect(again.status).toBe(409);
  const distinct = await json("POST", `/api/agent/bots/${bot.id}/waits`, {
    kind: "wait",
    prompt: "Позже",
    afterMs: 60_000,
  });
  expect(distinct.data.wait.id).not.toBe(created.data.wait.id);
  await json("DELETE", `/api/agent/bots/${bot.id}/waits/${distinct.data.wait.id}`);
});

test("bot pause and delete clean up obligations and waits", async () => {
  const paused = await json("PUT", `/api/agent/bots/${bot.id}`, { paused: true });
  expect(paused.data.bot.paused).toBe(true);
  const resumed = await json("PUT", `/api/agent/bots/${bot.id}`, { paused: false });
  expect(resumed.data.bot).not.toHaveProperty("paused");
  const item = await json("POST", `/api/agent/bots/${bot.id}/items`, { title: "Удалится" });
  expect(item.status).toBe(201);
  const deleted = await json("DELETE", `/api/agent/bots/${bot.id}`);
  expect(deleted.status).toBe(200);
  expect(deleted.data.bots).toEqual([]);
});
