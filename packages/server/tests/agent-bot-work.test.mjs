import "../../../tests/helpers/builtins.mjs";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vite-plus/test";

const root = await realpath(await mkdtemp(join(tmpdir(), "projector-bot-work-")));
const work = join(root, "work");
process.env.XDG_DATA_HOME = join(root, "data");
await mkdir(join(root, "data", "projector"), { recursive: true });
await mkdir(work, { recursive: true });
execFileSync("git", ["init", "-q", "-b", "main"], { cwd: work });
execFileSync("git", ["config", "user.email", "t@t"], { cwd: work });
execFileSync("git", ["config", "user.name", "t"], { cwd: work });
await writeFile(join(work, "a.txt"), "one\n");
execFileSync("git", ["add", "-A"], { cwd: work });
execFileSync("git", ["commit", "-qm", "init"], { cwd: work });
await writeFile(
  join(root, "data", "projector", "projects.json"),
  JSON.stringify({ projects: [{ id: "p1", name: "work", path: work, commands: [] }] }),
);

const agent = await import("../modules/agent/index.ts");
const { createBot, updateBot, deleteBot } = await import("../modules/agent-bots/index.ts");
const { createChatRole, deleteChatRole } = await import("../modules/agent-roles/index.ts");
const routines = await import("../modules/agent-routines/index.ts");
const {
  readAgentHistory,
  readChatRole,
  listRecentRuns,
  registerAgentBackend,
  unregisterAgentBackend,
} = agent;

const calls = [];
const jobCalls = [];
const jobOptions = [];
let orchestratedItemId = "";
let orchestratedJobId = "";
let capturedDiff = null;
let capturedResult = null;

registerAgentBackend({
  id: "fake-bot-work",
  label: "Fake Bot Work",
  async run(options) {
    calls.push({
      message: options.message,
      sessionId: options.sessionId,
      history: options.history,
      role: options.role,
      commands: !!options.commands,
      serverCommands: options.serverCommands === true,
    });
    const session = options.sessionId ?? "sess-bot-work";
    options.emit("session", { id: session, backend: "fake-bot-work" });
    if (options.message.includes("fail wake")) {
      options.emit("error", { error: "boom" });
      return;
    }
    if (options.message.includes("delegate now")) {
      const list = await options.commands({ operation: "list" });
      expect(list.commands.some((item) => item.id === "ide.agent.job.start")).toBe(true);
      await options.commands({
        operation: "describe",
        command: "ide.agent.job.start",
        scope: "editor:p1",
      });
      const created = await options.commands({
        operation: "execute",
        command: "ide.agent.bot.item.create",
        scope: "editor:p1",
        args: {
          title: "Сделать работу",
          doneMeans: "diff проверен",
          links: [{ kind: "pr", url: "https://example.com/pr/1" }],
        },
      });
      orchestratedItemId = created.item.id;
      const started = await options.commands({
        operation: "execute",
        command: "ide.agent.job.start",
        scope: "editor:p1",
        args: { task: "job task", agent: "fake-bot-job", itemId: created.item.id },
      });
      orchestratedJobId = started.id;
      options.emit("done", { text: `Delegated ${started.id}` });
      return;
    }
    if (options.message.includes("Проверь результат")) {
      const jobId = /\(([0-9a-f]{12}),/.exec(options.message)?.[1] ?? orchestratedJobId;
      capturedResult = await options.commands({
        operation: "execute",
        command: "ide.agent.job.result",
        scope: "editor:p1",
        args: { job: jobId },
      });
      capturedDiff = await options.commands({
        operation: "execute",
        command: "ide.agent.job.diff",
        scope: "editor:p1",
        args: { job: jobId },
      });
      options.emit("done", {
        text: `Краткий итог: ${jobId} files=${capturedDiff.diff.files.length}`,
      });
      return;
    }
    options.emit("text", { text: `Ответ: ${options.message.slice(0, 40)}` });
    options.emit("done", { text: `Ответ: ${options.message.slice(0, 40)}` });
  },
});

registerAgentBackend({
  id: "fake-bot-job",
  label: "Fake Bot Job",
  capabilities: { hosted: true },
  async run(options) {
    jobCalls.push(options.message);
    jobOptions.push({ selection: options.selection, mode: options.permissionMode });
    options.emit("session", { id: `job-${options.message.length}`, backend: "fake-bot-job" });
    await writeFile(join(options.cwd, "job.txt"), "done by job\n");
    options.emit("done", { text: "job finished" });
  },
});

const snapshot = () => ({
  roleId: "reviewer",
  name: "Worker",
  selection: { model: "test" },
  prompt: "Работай.",
});
const chatKey = (bot) => `fake-bot-work:p1:${bot.homeChatId}`;

async function until(check, timeoutMs = 8000) {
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
  routines.deleteBotWork(bot.id);
  await deleteBot(bot.id);
}

afterAll(async () => {
  routines.stopBotRoutines();
  routines.closeRoutineStore();
  agent.closeHistoryStore();
  unregisterAgentBackend("fake-bot-work");
  unregisterAgentBackend("fake-bot-job");
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("bot obligations, waits and delegation", () => {
  test("an item goes through its lifecycle and answering needs-user wakes the bot once", async () => {
    const bot = await createBot("Работник", "fake-bot-work", "p1", snapshot());
    const item = await routines.createBotItemService(bot.id, {
      title: "Проверить релиз",
      doneMeans: "Тесты и diff проверены",
      links: [
        { kind: "job", id: "job-old" },
        { kind: "workflow", id: "wf-1", runId: "run-1" },
        { kind: "pr", url: "https://example.com/pr/7" },
        { kind: "pr", url: "not-a-url" },
      ],
      comment: "Начало",
    });
    expect(item).toMatchObject({
      botId: bot.id,
      projectId: "p1",
      chat: bot.homeChatId,
      status: "planned",
      revision: 1,
      doneMeans: "Тесты и diff проверены",
      botName: "Работник",
    });
    expect(item.links).toHaveLength(3);
    expect(item.comments).toHaveLength(1);

    const working = await routines.updateBotItemService(bot.id, item.id, { status: "working" });
    expect(working).toMatchObject({ status: "working", revision: 2 });
    const commented = await routines.commentBotItemService(bot.id, item.id, "Жду CI", "user");
    expect(commented.comments.at(-1)).toMatchObject({ author: "user", text: "Жду CI" });
    const asked = await routines.updateBotItemService(bot.id, item.id, {
      status: "needs-user",
      question: "Продолжать?",
    });
    expect(asked).toMatchObject({ status: "needs-user", question: "Продолжать?" });

    const listed = await routines.listBotItemsService(bot.id);
    expect(listed.find((entry) => entry.id === item.id)?.status).toBe("needs-user");
    const all = await routines.listAllBotItemsService();
    expect(all.find((entry) => entry.id === item.id)).toMatchObject({ botName: "Работник" });

    const before = calls.length;
    const answered = await routines.answerBotItemService(bot.id, item.id, {
      text: "Да, продолжай",
    });
    expect(answered).toMatchObject({ status: "working", question: null });
    expect(answered.comments.at(-1)?.text).toBe("Да, продолжай");
    await expect(
      routines.answerBotItemService(bot.id, item.id, { text: "Ещё раз" }),
    ).rejects.toThrow("не ждёт ответа");
    await routines.waitForRoutineRuns();
    await until(() => calls.length === before + 1);
    expect(calls.at(-1)?.message).toContain("Да, продолжай");
    expect(calls.at(-1)?.commands).toBe(true);
    expect(calls.at(-1)?.serverCommands).toBe(true);
    const history = await readAgentHistory(chatKey(bot));
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      role: "user",
      auto: `item:${item.id}`,
      autoTitle: "Ответ по обязательству",
    });
    expect(history[1]).toMatchObject({
      role: "assistant",
      text: expect.stringContaining("Ответ:"),
    });
    expect(readChatRole(chatKey(bot))?.botId).toBe(bot.id);
    const recent = (await listRecentRuns()).find((entry) => entry.chat === chatKey(bot));
    expect(recent).toMatchObject({ status: "done", projectId: "p1" });

    const wakeCount = routines.listBotWakes(bot.id).length;
    await routines.tickRoutines();
    expect(routines.listBotWakes(bot.id).length).toBe(wakeCount);
    expect(calls.length).toBe(before + 1);
    await cleanup(bot);
  });

  test("one-shot waits and reminders fire once, cancel and miss late slots", async () => {
    const bot = await createBot("Таймер", "fake-bot-work", "p1", snapshot());
    const now = Date.now();
    const wait = await routines.createBotWaitService(bot.id, {
      kind: "wait",
      prompt: "Проверь состояние",
      fireAt: now + 50,
      requestId: "same-request",
    });
    const duplicate = await routines.createBotWaitService(bot.id, {
      kind: "wait",
      prompt: "Другой текст",
      fireAt: now + 10_000,
      requestId: "same-request",
    });
    expect(duplicate.id).toBe(wait.id);
    expect(routines.listBotWaits(bot.id)).toHaveLength(1);

    const before = calls.length;
    await routines.tickRoutines(now + 60);
    await routines.waitForRoutineRuns();
    await until(() => calls.length === before + 1);
    expect(calls.at(-1)?.message).toBe("Проверь состояние");
    expect(routines.readWake(wait.id)).toMatchObject({ status: "succeeded" });
    await routines.tickRoutines(now + 100);
    expect(calls.length).toBe(before + 1);

    const reminder = await routines.createBotWaitService(bot.id, {
      kind: "reminder",
      prompt: "Напомни позже",
      fireAt: Date.now() + 60_000,
      requestId: "cancel-me",
    });
    const canceled = await routines.cancelBotWaitService(bot.id, reminder.id);
    expect(canceled.status).toBe("canceled");
    await routines.tickRoutines(Date.now() + 120_000);
    await routines.waitForRoutineRuns();
    expect(calls.length).toBe(before + 1);

    const lateNow = Date.now();
    const late = await routines.createBotWaitService(bot.id, {
      kind: "wait",
      prompt: "Не должно запуститься",
      fireAt: lateNow + 20,
      requestId: "late",
    });
    await routines.tickRoutines(lateNow + 20 + 10 * 60_000 + 1000);
    await routines.waitForRoutineRuns();
    expect(calls.length).toBe(before + 1);
    expect(routines.readWake(late.id)).toMatchObject({ status: "missed" });
    expect(routines.readWake(late.id)?.error).toContain("Пропущено ожидание");
    await routines.tickRoutines();
    expect(routines.listBotWaits(bot.id).find((entry) => entry.id === wait.id)?.status).toBe(
      "succeeded",
    );
    await cleanup(bot);
  });

  test("a recovered running wake is interrupted and not repeated, queued wake continues", async () => {
    const bot = await createBot("Восстановление", "fake-bot-work", "p1", snapshot());
    const chat = chatKey(bot);
    const now = Date.now();
    const running = routines.insertWake({
      botId: bot.id,
      kind: "wait",
      trigger: "wait",
      dedupeKey: "recovery:running",
      chatId: chat,
      title: "Ожидание",
      prompt: "was running",
      fireAt: now - 1000,
      status: "running",
      now: now - 5000,
    }).wake;
    routines.updateWake(running.id, {
      startedAt: now - 4000,
      assistantTurnId: "assistant-open",
      userTurnId: "user-open",
    });
    await agent.writeAgentHistory(
      chat,
      [
        { id: "user-open", role: "user", text: "was running", tools: [] },
        { id: "assistant-open", role: "assistant", text: "", tools: [] },
      ],
      { project: "p1", backend: "fake-bot-work" },
    );
    const queued = routines.insertWake({
      botId: bot.id,
      kind: "wait",
      trigger: "wait",
      dedupeKey: "recovery:queued",
      chatId: bot.homeChatId,
      title: "Ожидание",
      prompt: "after restart",
      fireAt: now - 1000,
      status: "queued",
    }).wake;
    const before = calls.length;
    expect(await routines.recoverInterruptedWakes(now)).toBeGreaterThanOrEqual(1);
    expect(await routines.recoverInterruptedWakes(now)).toBe(0);
    expect(routines.readWake(running.id)).toMatchObject({ status: "interrupted" });
    expect(routines.readWake(running.id)?.error).toContain("перезапуском сервера");
    const repaired = await readAgentHistory(chat);
    expect(repaired.find((turn) => turn.id === "assistant-open")).toMatchObject({
      failure: expect.stringContaining("перезапуском сервера"),
      failureInfo: { class: "transport_error", code: "server_restart" },
    });
    await routines.tickRoutines(now);
    await routines.waitForRoutineRuns();
    await until(() => calls.length === before + 1);
    expect(calls.at(-1)?.message).toBe("after restart");
    expect(routines.readWake(queued.id)).toMatchObject({ status: "succeeded" });
    expect(calls.length).toBe(before + 1);
    await cleanup(bot);
  });

  test("the bot orchestrator delegates through an existing job, wakes on completion and checks diff", async () => {
    const bot = await createBot("Оркестратор", "fake-bot-work", "p1", snapshot());
    routines.startBotRoutines(undefined, 20);
    try {
      const wait = await routines.createBotWaitService(bot.id, {
        kind: "wait",
        prompt: "delegate now",
        fireAt: Date.now() + 5,
      });
      await until(() => routines.readWake(wait.id)?.status === "succeeded");
      await until(() => orchestratedJobId && jobCalls.length > 0);
      const finished = await until(async () => {
        const found = await agent.readJob(orchestratedJobId);
        return found && agent.isFinished(found.job.status) ? found : undefined;
      });
      expect(finished.job).toMatchObject({
        botId: bot.id,
        itemId: orchestratedItemId,
        projectId: "p1",
        status: "done",
      });
      await until(async () => {
        const current = await routines.readBotItemService(bot.id, orchestratedItemId);
        return (
          current.status === "working" &&
          current.links.some((link) => link.id === orchestratedJobId)
        );
      });
      await until(async () => {
        const history = await readAgentHistory(chatKey(bot));
        return history.length >= 4 && history[3].text.includes("Краткий итог");
      });
      const history = await readAgentHistory(chatKey(bot));
      expect(history[0]).toMatchObject({ role: "user", text: "delegate now" });
      expect(history[1]).toMatchObject({
        role: "assistant",
        text: expect.stringContaining("Delegated"),
      });
      expect(history[2]).toMatchObject({ role: "user", auto: `job:${orchestratedJobId}` });
      expect(history[2].text).toContain("Фоновое задание");
      expect(history[3]).toMatchObject({
        role: "assistant",
        text: expect.stringContaining(`Краткий итог: ${orchestratedJobId}`),
      });
      expect(capturedResult).toMatchObject({ id: orchestratedJobId, status: "done" });
      expect(capturedDiff?.diff?.files).toContain("job.txt");
      const second = calls.find((entry) => entry.message.includes("Проверь результат"));
      expect(second).toMatchObject({ commands: true, serverCommands: true });
      expect(second.sessionId).toBe("sess-bot-work");

      const wakeCount = routines.listBotWakes(bot.id).filter((wake) => wake.kind === "job").length;
      expect(wakeCount).toBe(1);
      await routines.syncFinishedJobWakes();
      await routines.tickRoutines();
      expect(routines.listBotWakes(bot.id).filter((wake) => wake.kind === "job")).toHaveLength(1);
    } finally {
      routines.stopBotRoutines();
      await cleanup(bot);
    }
  });

  test("bot job.start passes model and safe selection without changing permissions", async () => {
    const bot = await createBot("Селектор", "fake-bot-work", "p1", snapshot());
    const roleSettings = await createChatRole({
      name: "Selector role",
      agent: "fake-bot-job",
      selection: { model: "role-model", provider: "role:model" },
    });
    const role = roleSettings.created;
    expect(role).toBeTruthy();
    try {
      const commands = routines.createBotServerCommands({
        botId: bot.id,
        projectId: "p1",
        chat: chatKey(bot),
        scope: "editor:p1",
      });
      const started = await commands({
        operation: "execute",
        command: "ide.agent.job.start",
        scope: "editor:p1",
        args: {
          task: "choose model",
          agent: "fake-bot-job",
          role: role.id,
          model: "explicit-model",
          selection: {
            model: "ignored-model",
            provider: "selected:model",
            effort: "high",
            thinking: "low",
            reasoning_effort: "medium",
            fast: "true",
            budget: "1",
            steps: "10",
            mode: "bypassPermissions",
            "permission-mode": "bypassPermissions",
            approval: "never",
          },
        },
      });
      expect(started).toMatchObject({
        backend: "fake-bot-job",
        botId: bot.id,
        unattended: false,
        selection: {
          model: "explicit-model",
          provider: "selected:model",
          effort: "high",
          thinking: "low",
          reasoning_effort: "medium",
          fast: "true",
          budget: "1",
          steps: "10",
        },
      });
      expect(started.selection).not.toHaveProperty("mode");
      expect(started.selection).not.toHaveProperty("permission-mode");
      expect(started.permissionMode).toBeUndefined();
      await until(async () => (await agent.readJob(started.id))?.job.status === "done");
      expect(jobOptions.at(-1)).toMatchObject({
        selection: {
          model: "explicit-model",
          provider: "selected:model",
          effort: "high",
        },
      });
      expect(jobOptions.at(-1).mode).toBeUndefined();

      const direct = await commands({
        operation: "execute",
        command: "ide.agent.job.start",
        scope: "editor:p1",
        args: { task: "old call", agent: "fake-bot-job" },
      });
      expect(direct).toMatchObject({ backend: "fake-bot-job", unattended: false });
      expect(direct).not.toHaveProperty("permissionMode");
      await until(async () => (await agent.readJob(direct.id))?.job.status === "done");
    } finally {
      await deleteChatRole(role.id);
      await cleanup(bot);
    }
  });

  test("a paused bot skips new automatic wakes without deleting its queued records", async () => {
    const bot = await createBot("На паузе", "fake-bot-work", "p1", snapshot());
    await updateBot(bot.id, { paused: true });
    const wait = await routines.createBotWaitService(bot.id, {
      kind: "reminder",
      prompt: "Не будить",
      fireAt: Date.now() + 30,
    });
    const before = calls.length;
    await routines.tickRoutines(Date.now() + 40);
    await routines.waitForRoutineRuns();
    expect(calls.length).toBe(before);
    expect(routines.readWake(wait.id)).toMatchObject({
      status: "skipped",
      error: "Бот на паузе",
    });
    await updateBot(bot.id, { paused: false });
    await cleanup(bot);
  });

  test("server commands reject mutating another bot's items or waits", async () => {
    const botA = await createBot("Бот A", "fake-bot-work", "p1", snapshot());
    const botB = await createBot("Бот B", "fake-bot-work", "p2", snapshot());
    try {
      const itemB = await routines.createBotItemService(botB.id, { title: "Чужая задача" });
      const commands = routines.createBotServerCommands({
        botId: botA.id,
        projectId: "p1",
        chat: chatKey(botA),
        scope: "editor:p1",
      });
      for (const [command, args] of [
        ["ide.agent.bot.item.create", { bot: botB.id, title: "Инъекция" }],
        ["ide.agent.bot.item.update", { bot: botB.id, item: itemB.id, status: "done" }],
        ["ide.agent.bot.item.delete", { bot: botB.id, item: itemB.id }],
        ["ide.agent.bot.wait.create", { bot: botB.id, prompt: "Чужое ожидание", minutes: 5 }],
      ]) {
        await expect(
          commands({ operation: "execute", command, scope: "editor:p1", args }),
        ).rejects.toThrow("Бот принадлежит другому проекту");
      }
      expect(await routines.listBotItemsService(botB.id)).toHaveLength(1);
    } finally {
      await cleanup(botA);
      await cleanup(botB);
    }
  });
});
