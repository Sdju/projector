import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { ROUTINE_LIMITS } from "@ai-projector/core/modules/agent-bot/index.ts";
import type {
  AgentBot,
  BotRoutine,
  BotRoutineRun,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import {
  failInterruptedChatTurn,
  readRun,
  recordRecentRun,
  removeRun,
  runHeadlessChatTurn,
  stopRun,
  type AgentSelection,
  type HeadlessChatTurnResult,
} from "../agent/index.ts";
import { resolveOptionalRoute } from "../agent-routers/index.ts";
import { ensureBotWorkspace, readBot } from "../agent-bots/index.ts";
import { loadProjects } from "../projects/index.ts";
import { createBotServerCommands } from "./commands.ts";
import { readRoutineRecord, patchRoutine } from "./routines.ts";
import { readRoutineRun, runningRoutineRuns, updateRoutineRun } from "./runs.ts";
import { runningWakes, updateWake, type WakeRecord } from "./wakes.ts";

type PrepareAgent = (backend: string) => Promise<void>;

const RESTART_MESSAGE = "Выполнение прервано перезапуском сервера";

export function botRoutineChatKey(bot: AgentBot, backend = bot.agent): string {
  return `${backend}:${bot.projectId ?? ""}:${bot.homeChatId}`;
}

export function markSkippedOrMissed(
  routine: BotRoutine,
  run: BotRoutineRun,
  status: "skipped" | "missed",
  error: string,
  now: number,
): void {
  patchRoutine(
    routine.id,
    { lastRunAt: now, lastStatus: status, lastError: error, lastRunId: run.id },
    now,
  );
}

async function applyFailure(
  routine: BotRoutine,
  run: BotRoutineRun,
  status: "failed" | "interrupted",
  error: string,
  endedAt: number,
): Promise<void> {
  const current = readRoutineRecord(routine.id) ?? routine;
  const streak = current.consecutiveFailures + 1;
  const paused = streak >= ROUTINE_LIMITS.consecutiveFailures;
  patchRoutine(
    current.id,
    {
      lastRunAt: endedAt,
      lastStatus: status,
      lastError: paused
        ? `${error} · Расписание приостановлено после ${ROUTINE_LIMITS.consecutiveFailures} ошибок подряд`
        : error,
      lastRunId: run.id,
      consecutiveFailures: streak,
      ...(paused ? { enabled: false, nextRunAt: null } : {}),
    },
    endedAt,
  );
}

interface InterruptedRecord {
  botId: string;
  chatId: string;
  agentRunId: string | null;
  assistantTurnId: string | null;
  startedAt: number | null;
  createdAt: number;
}

async function cleanupInterruptedTurn(record: InterruptedRecord, now: number): Promise<void> {
  const agentRecord = record.agentRunId ? await readRun(record.agentRunId).catch(() => null) : null;
  if (record.agentRunId) {
    await stopRun(record.agentRunId).catch(() => {});
    await removeRun(record.agentRunId, { force: true }).catch(() => {});
  }
  let chatId = agentRecord?.chat ?? record.chatId;
  if (chatId && !chatId.includes(":")) {
    const bot = await readBot(record.botId).catch(() => undefined);
    if (bot) chatId = botRoutineChatKey(bot);
  }
  await failInterruptedChatTurn(chatId, record.assistantTurnId ?? undefined, RESTART_MESSAGE).catch(
    () => {},
  );
  if (agentRecord) {
    await recordRecentRun({
      id: record.agentRunId ?? randomUUID(),
      backend: agentRecord.backend,
      projectId: agentRecord.projectId ?? "",
      chat: agentRecord.chat ?? chatId,
      topic: agentRecord.message.trim().slice(0, 120),
      status: "error",
      error: RESTART_MESSAGE,
      failure: {
        class: "transport_error",
        message: RESTART_MESSAGE,
        code: "server_restart",
        retryable: true,
      },
      ...(agentRecord.session ? { session: agentRecord.session } : {}),
      ...(agentRecord.cwd ? { cwd: agentRecord.cwd } : {}),
      ...(agentRecord.selection ? { selection: agentRecord.selection } : {}),
      ...(agentRecord.permissionMode ? { permissionMode: agentRecord.permissionMode } : {}),
      startedAt: record.startedAt ?? record.createdAt,
      endedAt: now,
    }).catch(() => {});
  }
}

/** Marks running occurrences from a previous process as interrupted; queued ones continue. */
export async function recoverInterruptedRoutineRuns(
  now = Date.now(),
  activeIds?: ReadonlySet<string>,
): Promise<number> {
  const interrupted = runningRoutineRuns().filter((run) => !activeIds?.has(run.id));
  for (const run of interrupted) {
    updateRoutineRun(run.id, { status: "interrupted", endedAt: now, error: RESTART_MESSAGE });
    const routine = readRoutineRecord(run.routineId);
    if (routine) await applyFailure(routine, run, "interrupted", RESTART_MESSAGE, now);
    await cleanupInterruptedTurn(run, now);
  }
  return interrupted.length;
}

/** Marks running wakes from a previous process as interrupted; pending and queued ones continue. */
export async function recoverInterruptedWakes(
  now = Date.now(),
  activeIds?: ReadonlySet<string>,
): Promise<number> {
  const interrupted = runningWakes().filter((wake) => !activeIds?.has(wake.id));
  for (const wake of interrupted) {
    updateWake(wake.id, { status: "interrupted", endedAt: now, error: RESTART_MESSAGE }, now);
    await cleanupInterruptedTurn(wake, now);
  }
  return interrupted.length;
}

async function runBotTurn(options: {
  bot: AgentBot;
  prompt: string;
  auto: { id: string; title: string };
  prepare?: PrepareAgent;
  onChatKey?: (chatId: string) => void;
  onTurnIds: (ids: {
    chatId: string;
    runId: string;
    userTurnId: string;
    assistantTurnId: string;
  }) => Promise<void> | void;
}): Promise<HeadlessChatTurnResult> {
  const { bot, prompt, auto, prepare, onChatKey, onTurnIds } = options;
  const projectId = bot.projectId ?? "";
  let cwd: string;
  if (projectId) {
    const project = (await loadProjects()).find((item) => item.id === projectId);
    if (!project) throw new Error("Проект бота не найден");
    if (!(await stat(project.path)).isDirectory()) throw new Error("Папка проекта не найдена");
    cwd = project.path;
  } else {
    cwd = await ensureBotWorkspace(bot.id);
  }
  const role = { ...bot.role, selection: { ...bot.role.selection } };
  const routed = await resolveOptionalRoute(role.routerId, {
    message: prompt,
    roleId: role.roleId,
    projectId: projectId || undefined,
  });
  const backend = routed?.backend || bot.agent;
  const chatId = botRoutineChatKey(bot, backend);
  onChatKey?.(chatId);
  if (routed) {
    role.selection = { ...role.selection, ...routed.selection };
    delete role.routerId;
  }
  if (prepare) await prepare(backend);
  const selection: AgentSelection = role.selection;
  const commands = createBotServerCommands({
    botId: bot.id,
    projectId,
    chat: chatId,
    scope: projectId ? `editor:${projectId}` : `bot:${bot.id}`,
  });
  return runHeadlessChatTurn({
    chat: chatId,
    backend,
    projectId,
    cwd,
    message: prompt,
    role,
    selection,
    permissionMode:
      role.permissionMode || selection.mode || selection["permission-mode"] || undefined,
    auto,
    serverCommands: true,
    commands,
    onTurnIds: (ids) => onTurnIds({ chatId, ...ids }),
  });
}

function autoForWake(wake: WakeRecord): { id: string; title: string } {
  if (wake.kind === "job")
    return { id: `job:${wake.sourceId ?? wake.id}`, title: "Задание завершено" };
  if (wake.kind === "item")
    return {
      id: `item:${wake.itemId ?? wake.sourceId ?? wake.id}`,
      title: "Ответ по обязательству",
    };
  return {
    id: `wait:${wake.id}`,
    title: wake.kind === "reminder" ? "Напоминание" : "Ожидание",
  };
}

export async function executeRun(
  run: BotRoutineRun,
  initialRoutine: BotRoutine,
  bot: AgentBot,
  prepare?: PrepareAgent,
): Promise<void> {
  const routine = readRoutineRecord(initialRoutine.id) ?? initialRoutine;
  let chatId = botRoutineChatKey(bot);
  try {
    const result = await runBotTurn({
      bot,
      prompt: routine.prompt,
      auto: { id: `routine:${routine.id}`, title: routine.name },
      prepare,
      onChatKey: (key) => {
        chatId = key;
      },
      onTurnIds: (ids) => {
        updateRoutineRun(run.id, {
          chatId: ids.chatId,
          agentRunId: ids.runId,
          userTurnId: ids.userTurnId,
          assistantTurnId: ids.assistantTurnId,
        });
      },
    });
    const endedAt = Date.now();
    if (result.status === "done") {
      updateRoutineRun(run.id, {
        status: "succeeded",
        endedAt,
        error: null,
        resultPreview: result.resultPreview || null,
      });
      patchRoutine(
        routine.id,
        {
          lastRunAt: endedAt,
          lastStatus: "succeeded",
          lastError: null,
          lastRunId: run.id,
          consecutiveFailures: 0,
        },
        endedAt,
      );
    } else {
      const error =
        result.error || (result.status === "stopped" ? "Запуск остановлен" : "Ошибка агента");
      updateRoutineRun(run.id, {
        status: "failed",
        endedAt,
        error,
        resultPreview: result.resultPreview || null,
      });
      await applyFailure(routine, run, "failed", error, endedAt);
    }
  } catch (error) {
    const endedAt = Date.now();
    const message = error instanceof Error ? error.message : "Не удалось выполнить расписание";
    updateRoutineRun(run.id, { status: "failed", endedAt, error: message });
    await applyFailure(routine, run, "failed", message, endedAt);
    const latest = readRoutineRun(run.id) ?? run;
    if (latest.assistantTurnId) {
      await failInterruptedChatTurn(chatId, latest.assistantTurnId, message).catch(() => {});
    }
  }
}

export async function executeWake(
  wake: WakeRecord,
  bot: AgentBot,
  prepare?: PrepareAgent,
): Promise<void> {
  let chatId = wake.chatId || botRoutineChatKey(bot);
  try {
    const result = await runBotTurn({
      bot,
      prompt: wake.prompt,
      auto: autoForWake(wake),
      prepare,
      onChatKey: (key) => {
        chatId = key;
      },
      onTurnIds: (ids) => {
        updateWake(wake.id, {
          chatId: ids.chatId,
          agentRunId: ids.runId,
          userTurnId: ids.userTurnId,
          assistantTurnId: ids.assistantTurnId,
        });
      },
    });
    const endedAt = Date.now();
    if (result.status === "done") {
      updateWake(
        wake.id,
        {
          status: "succeeded",
          endedAt,
          error: null,
          resultPreview: result.resultPreview || null,
        },
        endedAt,
      );
    } else {
      const error =
        result.error || (result.status === "stopped" ? "Запуск остановлен" : "Ошибка агента");
      updateWake(wake.id, { status: "failed", endedAt, error }, endedAt);
    }
  } catch (error) {
    const endedAt = Date.now();
    const message = error instanceof Error ? error.message : "Не удалось выполнить пробуждение";
    const current = updateWake(wake.id, { status: "failed", endedAt, error: message }, endedAt);
    if (current?.assistantTurnId) {
      await failInterruptedChatTurn(chatId, current.assistantTurnId, message).catch(() => {});
    }
  }
}
