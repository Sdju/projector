import "../../../tests/helpers/builtins.mjs";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vite-plus/test";

const root = await mkdtemp(join(tmpdir(), "projector-routines-api-"));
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
const { closeRoutineStore, insertRoutineRun, tickRoutines } =
  await import("../modules/agent-routines/index.ts");

registerAgentBackend({
  id: "fake-routine-api",
  label: "Fake Routine API",
  async run(options) {
    options.emit("session", { id: "sess-api", backend: "fake-routine-api" });
    options.emit("text", { text: "API brief" });
    options.emit("done", { text: "API brief" });
  },
});

const bot = await createBot("API bot", "fake-routine-api", "p1", {
  roleId: "reviewer",
  name: "Reviewer",
  selection: {},
  prompt: "Brief.",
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
  unregisterAgentBackend("fake-routine-api");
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

const until = async (check) => {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("condition not met in time");
};

test("routine API creates, updates, runs, pauses, resumes and deletes a routine with activity", async () => {
  const listed = await json("GET", `/api/agent/bots/${bot.id}/routines`);
  expect(listed).toEqual({ status: 200, data: { routines: [] } });

  const created = await json("POST", `/api/agent/bots/${bot.id}/routines`, {
    name: "Brief",
    prompt: "hello",
    schedule: { type: "interval", everyMs: 60_000 },
  });
  expect(created.status).toBe(201);
  expect(created.data.routine).toMatchObject({
    botId: bot.id,
    name: "Brief",
    prompt: "hello",
    enabled: true,
    lastStatus: "never",
  });
  expect(created.data.routine.nextRunAt).toBeGreaterThan(Date.now());
  const routine = created.data.routine;

  const bad = await json("POST", `/api/agent/bots/${bot.id}/routines`, {
    name: "Too fast",
    prompt: "hello",
    schedule: { type: "interval", everyMs: 100 },
  });
  expect(bad.status).toBe(400);

  const run = await json("POST", `/api/agent/bots/${bot.id}/routines/${routine.id}/run`, {
    requestId: "api-run-1",
  });
  expect(run.status).toBe(202);
  expect(run.data.run).toMatchObject({ status: "queued", trigger: "manual" });
  const activity = await until(async () => {
    const found = await json("GET", `/api/agent/bots/${bot.id}/activity`);
    return found.data.activity?.find((entry) => entry.status === "succeeded");
  });
  expect(activity).toMatchObject({
    kind: "routine",
    routineId: routine.id,
    trigger: "manual",
    resultPreview: "API brief",
  });
  const after = await json("GET", `/api/agent/bots/${bot.id}/routines`);
  expect(after.data.routines[0]).toMatchObject({ lastStatus: "succeeded", lastError: null });

  const updated = await json("PUT", `/api/agent/bots/${bot.id}/routines/${routine.id}`, {
    name: "Morning brief",
    prompt: "new prompt",
  });
  expect(updated.status).toBe(200);
  expect(updated.data.routine).toMatchObject({ name: "Morning brief", prompt: "new prompt" });

  const paused = await json("POST", `/api/agent/bots/${bot.id}/routines/${routine.id}/pause`);
  expect(paused.data.routine).toMatchObject({ enabled: false, nextRunAt: null });
  const resumed = await json("POST", `/api/agent/bots/${bot.id}/routines/${routine.id}/resume`);
  expect(resumed.data.routine.enabled).toBe(true);
  await tickRoutines();

  insertRoutineRun({
    routineId: routine.id,
    botId: bot.id,
    runKey: `${routine.id}:manual:already-waiting`,
    trigger: "manual",
    status: "queued",
    chatId: bot.homeChatId,
  });
  const conflict = await json("POST", `/api/agent/bots/${bot.id}/routines/${routine.id}/run`, {});
  expect(conflict.status).toBe(409);
  expect(conflict.data.error).toContain("ожидающий запуск");

  const deleted = await json("DELETE", `/api/agent/bots/${bot.id}/routines/${routine.id}`);
  expect(deleted.status).toBe(200);
  expect(deleted.data.routines).toEqual([]);

  const missing = await json("DELETE", `/api/agent/bots/${bot.id}/routines/${routine.id}`);
  expect(missing.status).toBe(404);
});
