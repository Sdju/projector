import "../../../tests/helpers/builtins.mjs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vite-plus/test";
import {
  ROUTINE_LIMITS,
  nextScheduledRunAt,
  normalizeRoutineSchedule,
  parseTimeOfDay,
} from "../../core/modules/agent-bot/index.ts";

const root = await mkdtemp(join(tmpdir(), "projector-routines-"));
const work = join(root, "work");
process.env.XDG_DATA_HOME = join(root, "data");
await mkdir(join(root, "data", "projector"), { recursive: true });
await mkdir(work, { recursive: true });
await writeFile(
  join(root, "data", "projector", "projects.json"),
  JSON.stringify({ projects: [{ id: "p1", name: "work", path: work, commands: [] }] }),
);

const { registerAgentBackend, unregisterAgentBackend } = await import("../modules/agent/index.ts");
const { readAgentHistory, closeHistoryStore, listRecentRuns, readChatRole } =
  await import("../modules/agent/index.ts");
const { createBot, deleteBot } = await import("../modules/agent-bots/index.ts");
const routines = await import("../modules/agent-routines/index.ts");

const calls = [];
const releases = [];
registerAgentBackend({
  id: "fake-routine",
  label: "Fake Routine",
  async run(options) {
    calls.push({
      message: options.message,
      history: options.history,
      sessionId: options.sessionId,
      role: options.role,
    });
    if (options.message.includes("fail")) {
      options.emit("error", { error: "boom" });
      return;
    }
    if (options.message.includes("hang")) {
      await new Promise((resolve) => releases.push(resolve));
      options.emit("session", { id: "sess-hang", backend: "fake-routine" });
      options.emit("done", { text: "release done" });
      return;
    }
    const session = options.sessionId ?? "sess-bot";
    options.emit("session", { id: session, backend: "fake-routine" });
    options.emit("text", { text: "Brief ready" });
    options.emit("done", { text: "Brief ready" });
  },
});

const snapshot = () => ({
  roleId: "reviewer",
  name: "Reviewer",
  selection: { model: "test" },
  prompt: "Проверяй проект.",
});

const newBot = (name) => createBot(name, "fake-routine", "p1", snapshot());
const chatKey = (bot) => `fake-routine:p1:${bot.homeChatId}`;
const interval = { type: "interval", everyMs: 60_000 };

async function until(check, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error("condition not met in time");
}

async function cleanup(bot) {
  routines.deleteBotRoutines(bot.id);
  await deleteBot(bot.id);
}

afterAll(async () => {
  routines.stopBotRoutines();
  routines.closeRoutineStore();
  closeHistoryStore();
  unregisterAgentBackend("fake-routine");
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

test("schedule helpers normalize interval, fixed time and once, and find the next slot", () => {
  expect(parseTimeOfDay("09:05")).toEqual({ hour: 9, minute: 5 });
  expect(normalizeRoutineSchedule({ type: "interval", everyMs: 1000 })).toBeUndefined();
  expect(normalizeRoutineSchedule(interval)).toEqual(interval);
  expect(
    normalizeRoutineSchedule({ type: "fixed_time", timeOfDay: "9:05", weekdays: [5, 1, 5] }),
  ).toEqual({ type: "fixed_time", timeOfDay: "09:05", weekdays: [1, 5] });
  expect(normalizeRoutineSchedule({ type: "once", runAt: "2030-01-02T03:04:00Z" })).toEqual({
    type: "once",
    runAt: Date.parse("2030-01-02T03:04:00Z"),
  });
  const fixed = { type: "fixed_time", timeOfDay: "09:30", weekdays: [1] };
  const monday = new Date(2030, 0, 7, 10, 0).getTime();
  const next = new Date(nextScheduledRunAt(fixed, monday));
  expect(next.getDay()).toBe(1);
  expect(next.getHours()).toBe(9);
  expect(next.getMinutes()).toBe(30);
  expect(next.getTime()).toBeGreaterThan(monday);
  expect(nextScheduledRunAt({ type: "once", runAt: 100 }, 100)).toBeNull();
  expect(nextScheduledRunAt(interval, 500)).toBe(60_500);
});

test("Run now executes a routine in Home Chat, saves role and session, and appears in the work center", async () => {
  const bot = await newBot("Brief bot");
  const routine = await routines.createBotRoutine(bot.id, {
    name: "Утренний brief",
    prompt: "Собери brief",
    schedule: interval,
  });
  expect(routine.nextRunAt).toBeGreaterThan(Date.now());
  const before = calls.length;
  const queued = await routines.runBotRoutineNow(bot.id, routine.id, "req-1");
  expect(queued.status).toBe("queued");
  await routines.waitForRoutineRuns();
  await until(() => calls.length === before + 1);

  const [after] = await routines.listBotRoutines(bot.id);
  expect(after).toMatchObject({
    lastStatus: "succeeded",
    lastError: null,
    consecutiveFailures: 0,
  });
  const history = await readAgentHistory(chatKey(bot));
  expect(history).toHaveLength(2);
  expect(history[0]).toMatchObject({
    role: "user",
    text: "Собери brief",
    auto: `routine:${routine.id}`,
    autoTitle: "Утренний brief",
  });
  expect(history[1]).toMatchObject({ role: "assistant", text: "Brief ready" });
  expect(history[1].run).toBeUndefined();
  expect(history[1].session).toEqual({ backend: "fake-routine", id: "sess-bot" });
  expect(readChatRole(chatKey(bot))?.botId).toBe(bot.id);
  const recent = (await listRecentRuns()).find((entry) => entry.chat === chatKey(bot));
  expect(recent).toMatchObject({
    status: "done",
    resultPreview: "Brief ready",
    projectId: "p1",
  });
  const activity = await routines.listBotActivity(bot.id);
  expect(activity[0]).toMatchObject({
    kind: "routine",
    status: "succeeded",
    trigger: "manual",
    routineName: "Утренний brief",
    resultPreview: "Brief ready",
  });

  // The next answer continues the external agent's native session instead of replaying history.
  await routines.runBotRoutineNow(bot.id, routine.id);
  await routines.waitForRoutineRuns();
  expect(calls.at(-1)).toMatchObject({ sessionId: "sess-bot", history: [] });
  expect(await readAgentHistory(chatKey(bot))).toHaveLength(4);

  // Replaying the same manual request id returns the old run and does not start another answer.
  const count = calls.length;
  const duplicate = await routines.runBotRoutineNow(bot.id, routine.id, "req-1");
  expect(duplicate.status).toBe("succeeded");
  await routines.waitForRoutineRuns();
  expect(calls.length).toBe(count);
  await cleanup(bot);
});

test("pause and resume control the next run and delete removes the routine", async () => {
  const bot = await newBot("Pause bot");
  const routine = await routines.createBotRoutine(bot.id, {
    name: "Paused",
    prompt: "ok",
    schedule: interval,
  });
  const paused = await routines.pauseBotRoutine(bot.id, routine.id);
  expect(paused).toMatchObject({ enabled: false, nextRunAt: null });
  const resumed = await routines.resumeBotRoutine(bot.id, routine.id);
  expect(resumed.enabled).toBe(true);
  expect(resumed.nextRunAt).toBeGreaterThan(Date.now());
  await routines.deleteBotRoutine(bot.id, routine.id);
  expect(await routines.listBotRoutines(bot.id)).toEqual([]);
  await cleanup(bot);
});

test("a due slot runs once, a busy bot keeps only one waiting run, and a second slot is skipped", async () => {
  const bot = await newBot("Overlap bot");
  const runAt = Date.now() + 60_000;
  const first = await routines.createBotRoutine(bot.id, {
    name: "First",
    prompt: "hang first",
    schedule: { type: "once", runAt },
  });
  const second = await routines.createBotRoutine(bot.id, {
    name: "Second",
    prompt: "ok second",
    schedule: { type: "once", runAt },
  });
  const before = calls.length;
  await routines.tickRoutines(runAt + 10);
  await until(() => releases.length > 0);
  // A repeated tick for the same slot must not add a duplicate occurrence.
  await routines.tickRoutines(runAt + 20);
  const during = await routines.listBotActivity(bot.id, 20);
  expect(during.filter((entry) => entry.trigger === "schedule")).toHaveLength(2);
  expect(during.some((entry) => entry.status === "skipped")).toBe(true);

  const queuedManual = await routines.runBotRoutineNow(bot.id, second.id, "manual-1");
  expect(queuedManual.status).toBe("queued");
  await expect(routines.runBotRoutineNow(bot.id, first.id, "manual-2")).rejects.toThrow(
    "уже есть ожидающий запуск",
  );
  while (releases.length) releases.shift()();
  await routines.waitForRoutineRuns();
  expect(calls.length).toBe(before + 2);
  const activity = await routines.listBotActivity(bot.id, 20);
  expect(activity.filter((entry) => entry.status === "succeeded")).toHaveLength(2);
  expect(
    activity.filter((entry) => entry.status === "succeeded" && entry.trigger === "manual"),
  ).toHaveLength(1);
  expect((await routines.listBotRoutines(bot.id)).map((item) => item.lastStatus)).toEqual([
    "succeeded",
    "succeeded",
  ]);
  expect(
    activity.filter((entry) => entry.routineId === second.id && entry.status === "skipped"),
  ).toHaveLength(1);
  await cleanup(bot);
});

test("a deterministic slot key survives a repeated insert and a queued run executes after recovery", async () => {
  const bot = await newBot("Queue bot");
  const runAt = Date.now() + 30_000;
  const routine = await routines.createBotRoutine(bot.id, {
    name: "Queued once",
    prompt: "ok after restart",
    schedule: { type: "once", runAt },
  });
  const runKey = `${routine.id}:schedule:${runAt}`;
  const first = routines.insertRoutineRun({
    routineId: routine.id,
    botId: bot.id,
    runKey,
    trigger: "schedule",
    scheduledFor: runAt,
    status: "queued",
    chatId: chatKey(bot),
  });
  const duplicate = routines.insertRoutineRun({
    routineId: routine.id,
    botId: bot.id,
    runKey,
    trigger: "schedule",
    scheduledFor: runAt,
    status: "queued",
    chatId: chatKey(bot),
  });
  expect(first.inserted).toBe(true);
  expect(duplicate.inserted).toBe(false);
  expect(duplicate.run.id).toBe(first.run.id);
  const before = calls.length;
  // The routine's nextRunAt is already consumed by the persisted slot; the queued row runs once.
  routines.patchRoutine(routine.id, { nextRunAt: null });
  await routines.tickRoutines(runAt + 10);
  await routines.waitForRoutineRuns();
  expect(calls.length).toBe(before + 1);
  expect((await routines.listBotActivity(bot.id))[0]).toMatchObject({
    status: "succeeded",
    trigger: "schedule",
  });
  await cleanup(bot);
});

test("global concurrency keeps a third bot's run queued instead of dropping or starting it", async () => {
  const bots = await Promise.all([
    newBot("Parallel one"),
    newBot("Parallel two"),
    newBot("Parallel three"),
  ]);
  const runAt = Date.now() + 45_000;
  for (const [index, bot] of bots.entries()) {
    await routines.createBotRoutine(bot.id, {
      name: `Parallel ${index}`,
      prompt: `hang ${index}`,
      schedule: { type: "once", runAt },
    });
  }
  const before = calls.length;
  await routines.tickRoutines(runAt + 10);
  await until(() => releases.length === ROUTINE_LIMITS.totalConcurrency);
  expect(calls.length).toBe(before + ROUTINE_LIMITS.totalConcurrency);
  const third = await routines.listBotActivity(bots[2].id);
  expect(third[0]).toMatchObject({ status: "queued" });
  const releaser = setInterval(() => {
    while (releases.length) releases.shift()();
  }, 5);
  try {
    await routines.waitForRoutineRuns();
    await until(() => calls.length === before + 3);
  } finally {
    clearInterval(releaser);
  }
  for (const bot of bots) await cleanup(bot);
});

test("a late fixed slot is recorded as missed instead of running unexpectedly", async () => {
  const bot = await newBot("Missed bot");
  const runAt = Date.now() + 10_000;
  const routine = await routines.createBotRoutine(bot.id, {
    name: "Once late",
    prompt: "must not run",
    schedule: { type: "once", runAt },
  });
  const before = calls.length;
  await routines.tickRoutines(runAt + ROUTINE_LIMITS.missedGraceMs + 1000);
  await routines.waitForRoutineRuns();
  expect(calls.length).toBe(before);
  const [after] = await routines.listBotRoutines(bot.id);
  expect(after).toMatchObject({ lastStatus: "missed", nextRunAt: null });
  expect(after.lastError).toContain("Пропущено расписание");
  const activity = await routines.listBotActivity(bot.id);
  expect(activity[0]).toMatchObject({
    status: "missed",
    routineId: routine.id,
    scheduledFor: runAt,
  });
  expect(await readAgentHistory(chatKey(bot))).toEqual([]);
  await cleanup(bot);
});

test("three failures in a row pause the routine and keep the error visible", async () => {
  const bot = await newBot("Failure bot");
  const routine = await routines.createBotRoutine(bot.id, {
    name: "Broken",
    prompt: "fail please",
    schedule: interval,
  });
  for (let attempt = 1; attempt <= 3; attempt++) {
    await routines.runBotRoutineNow(bot.id, routine.id, `fail-${attempt}`);
    await routines.waitForRoutineRuns();
    const [current] = await routines.listBotRoutines(bot.id);
    expect(current.lastStatus).toBe("failed");
    expect(current.consecutiveFailures).toBe(attempt);
    if (attempt < 3) expect(current.enabled).toBe(true);
    else {
      expect(current.enabled).toBe(false);
      expect(current.nextRunAt).toBeNull();
      expect(current.lastError).toContain("приостановлено");
    }
  }
  expect(
    (await routines.listBotActivity(bot.id)).filter((entry) => entry.status === "failed"),
  ).toHaveLength(3);
  await cleanup(bot);
});

test("the hourly start limit skips a run without calling the agent", async () => {
  const bot = await newBot("Limit bot");
  const routine = await routines.createBotRoutine(bot.id, {
    name: "Limited",
    prompt: "ok",
    schedule: interval,
  });
  const now = Date.now();
  for (let index = 0; index < ROUTINE_LIMITS.runsPerHour; index++) {
    const { run } = routines.insertRoutineRun({
      routineId: routine.id,
      botId: bot.id,
      runKey: `${routine.id}:seed:${index}`,
      trigger: "schedule",
      status: "succeeded",
      chatId: chatKey(bot),
      now: now - 10_000,
    });
    routines.updateRoutineRun(run.id, { startedAt: now - 1000 });
  }
  const before = calls.length;
  await routines.runBotRoutineNow(bot.id, routine.id, "over-limit");
  await routines.waitForRoutineRuns();
  expect(calls.length).toBe(before);
  const activity = await routines.listBotActivity(bot.id);
  expect(activity[0]).toMatchObject({ status: "skipped", trigger: "manual" });
  expect(activity[0].error).toContain("лимит запусков");
  await cleanup(bot);
});

test("recovery marks a running occurrence interrupted and repairs its open Home Chat turn", async () => {
  const bot = await newBot("Recovery bot");
  const routine = await routines.createBotRoutine(bot.id, {
    name: "Interrupted",
    prompt: "was running",
    schedule: interval,
  });
  const { run } = routines.insertRoutineRun({
    routineId: routine.id,
    botId: bot.id,
    runKey: `${routine.id}:broken`,
    trigger: "schedule",
    status: "running",
    chatId: chatKey(bot),
  });
  routines.updateRoutineRun(run.id, {
    startedAt: Date.now() - 5000,
    assistantTurnId: "assistant-open",
    userTurnId: "user-open",
  });
  routines.patchRoutine(routine.id, {
    lastStatus: "running",
    lastRunId: run.id,
    nextRunAt: null,
  });
  const { writeAgentHistory } = await import("../modules/agent/index.ts");
  await writeAgentHistory(
    chatKey(bot),
    [
      { id: "user-open", role: "user", text: "was running", tools: [] },
      { id: "assistant-open", role: "assistant", text: "", tools: [] },
    ],
    { project: "p1", backend: "fake-routine" },
  );
  const before = calls.length;
  expect(await routines.recoverInterruptedRoutineRuns(Date.now())).toBeGreaterThanOrEqual(1);
  expect(await routines.recoverInterruptedRoutineRuns()).toBe(0);
  expect(calls.length).toBe(before);
  const repaired = routines.readRoutineRun(run.id);
  expect(repaired).toMatchObject({ status: "interrupted" });
  expect(repaired.error).toContain("перезапуском сервера");
  const [after] = await routines.listBotRoutines(bot.id);
  expect(after).toMatchObject({ lastStatus: "interrupted" });
  expect(after.lastError).toContain("перезапуском сервера");
  const history = await readAgentHistory(chatKey(bot));
  expect(history[1]).toMatchObject({
    id: "assistant-open",
    failure: expect.stringContaining("перезапуском сервера"),
    failureInfo: { class: "transport_error", code: "server_restart" },
  });
  await cleanup(bot);
});

test("deleting a bot's routines removes them and their run journal", async () => {
  const bot = await newBot("Deleted bot");
  const routine = await routines.createBotRoutine(bot.id, {
    name: "Orphan",
    prompt: "ok",
    schedule: interval,
  });
  routines.insertRoutineRun({
    routineId: routine.id,
    botId: bot.id,
    runKey: `${routine.id}:orphan`,
    trigger: "manual",
    status: "queued",
    chatId: chatKey(bot),
  });
  routines.deleteBotRoutines(bot.id);
  expect(routines.listRoutineRecords(bot.id)).toEqual([]);
  expect(routines.listRoutineRuns(bot.id)).toEqual([]);
  await deleteBot(bot.id);
});

test("periodic scheduler ticks do not interrupt an active routine run", async () => {
  const bot = await newBot("Long-running bot");
  const routine = await routines.createBotRoutine(bot.id, {
    name: "Slow brief",
    prompt: "hang slow",
    schedule: interval,
  });
  routines.startBotRoutines(undefined, 20);
  try {
    const queued = await routines.runBotRoutineNow(bot.id, routine.id, "slow-1");
    await until(() => releases.length === 1);
    const open = await readAgentHistory(chatKey(bot));
    expect(open.at(-1).run).toBe(routines.readRoutineRun(queued.id).agentRunId);
    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(routines.readRoutineRun(queued.id)).toMatchObject({ status: "running" });
    releases.shift()();
    await routines.waitForRoutineRuns();
    expect(routines.readRoutineRun(queued.id)).toMatchObject({
      status: "succeeded",
      error: null,
    });
  } finally {
    routines.stopBotRoutines();
    await cleanup(bot);
  }
});

test("queued routine waits while Home Chat already has a live run", async () => {
  const { createRun, removeRun, runDirectory } = await import("../modules/agent/index.ts");
  const { os } = await import("@ai-projector/core/modules/os/index.ts");
  const bot = await newBot("Busy chat bot");
  const routine = await routines.createBotRoutine(bot.id, {
    name: "Wait for chat",
    prompt: "after user",
    schedule: interval,
  });
  const liveRunId = await createRun({
    backend: "fake-routine",
    message: "user turn",
    history: [],
    cwd: work,
    projectId: "p1",
    chat: chatKey(bot),
    approvals: false,
    startedAt: Date.now(),
  });
  const identity = await os.processes.identity(process.pid);
  await writeFile(
    join(runDirectory(liveRunId), "process.json"),
    JSON.stringify({ pid: process.pid, identity }),
  );
  try {
    const before = calls.length;
    const queued = await routines.runBotRoutineNow(bot.id, routine.id, "wait-live");
    await routines.waitForRoutineRuns();
    expect(calls.length).toBe(before);
    expect(routines.readRoutineRun(queued.id)).toMatchObject({ status: "queued" });

    await rm(join(runDirectory(liveRunId), "process.json"), { force: true });
    await removeRun(liveRunId, { force: true });
    await routines.tickRoutines();
    await routines.waitForRoutineRuns();
    expect(calls.length).toBe(before + 1);
    expect(routines.readRoutineRun(queued.id)).toMatchObject({ status: "succeeded" });
  } finally {
    await rm(join(runDirectory(liveRunId), "process.json"), { force: true }).catch(() => {});
    await removeRun(liveRunId, { force: true }).catch(() => {});
    await cleanup(bot);
  }
});
