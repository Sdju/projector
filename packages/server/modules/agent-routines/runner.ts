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
} from "../agent/index.ts";
import { resolveOptionalRoute } from "../agent-routers/index.ts";
import { loadProjects } from "../projects/index.ts";
import { readRoutineRecord, patchRoutine } from "./routines.ts";
import { readRoutineRun, runningRoutineRuns, updateRoutineRun } from "./runs.ts";

type PrepareAgent = (backend: string) => Promise<void>;

export function botRoutineChatKey(bot: AgentBot, backend = bot.agent): string {
  return `${backend}:${bot.projectId}:${bot.homeChatId}`;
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

/** Marks running occurrences from a previous process as interrupted; queued ones continue. */
export async function recoverInterruptedRoutineRuns(
  now = Date.now(),
  activeIds?: ReadonlySet<string>,
): Promise<number> {
  const interrupted = runningRoutineRuns().filter((run) => !activeIds?.has(run.id));
  if (!interrupted.length) return 0;
  const message = "Выполнение прервано перезапуском сервера";
  for (const run of interrupted) {
    updateRoutineRun(run.id, { status: "interrupted", endedAt: now, error: message });
    const agentRecord = run.agentRunId ? await readRun(run.agentRunId).catch(() => null) : null;
    if (run.agentRunId) {
      await stopRun(run.agentRunId).catch(() => {});
      await removeRun(run.agentRunId, { force: true }).catch(() => {});
    }
    const routine = readRoutineRecord(run.routineId);
    if (routine) await applyFailure(routine, run, "interrupted", message, now);
    await failInterruptedChatTurn(run.chatId, run.assistantTurnId ?? undefined, message).catch(
      () => {},
    );
    if (agentRecord) {
      await recordRecentRun({
        id: run.agentRunId ?? randomUUID(),
        backend: agentRecord.backend,
        projectId: agentRecord.projectId ?? "",
        chat: agentRecord.chat ?? run.chatId,
        topic: agentRecord.message.trim().slice(0, 120),
        status: "error",
        error: message,
        failure: {
          class: "transport_error",
          message,
          code: "server_restart",
          retryable: true,
        },
        ...(agentRecord.session ? { session: agentRecord.session } : {}),
        ...(agentRecord.cwd ? { cwd: agentRecord.cwd } : {}),
        ...(agentRecord.selection ? { selection: agentRecord.selection } : {}),
        ...(agentRecord.permissionMode ? { permissionMode: agentRecord.permissionMode } : {}),
        startedAt: run.startedAt ?? run.createdAt,
        endedAt: now,
      }).catch(() => {});
    }
  }
  return interrupted.length;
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
    const project = (await loadProjects()).find((item) => item.id === bot.projectId);
    if (!project) throw new Error("Проект бота не найден");
    if (!(await stat(project.path)).isDirectory()) throw new Error("Папка проекта не найдена");
    const role = { ...bot.role, selection: { ...bot.role.selection } };
    const routed = await resolveOptionalRoute(role.routerId, {
      message: routine.prompt,
      roleId: role.roleId,
      projectId: bot.projectId,
    });
    const backend = routed?.backend || bot.agent;
    chatId = botRoutineChatKey(bot, backend);
    if (routed) {
      role.selection = { ...role.selection, ...routed.selection };
      delete role.routerId;
    }
    if (prepare) await prepare(backend);
    const selection: AgentSelection = role.selection;
    const result = await runHeadlessChatTurn({
      chat: chatId,
      backend,
      projectId: bot.projectId,
      cwd: project.path,
      message: routine.prompt,
      role,
      selection,
      permissionMode:
        role.permissionMode || selection.mode || selection["permission-mode"] || undefined,
      auto: { id: `routine:${routine.id}`, title: routine.name },
      onTurnIds: async (ids) => {
        updateRoutineRun(run.id, {
          chatId,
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
