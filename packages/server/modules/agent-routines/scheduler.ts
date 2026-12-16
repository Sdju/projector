import { randomUUID } from "node:crypto";
import {
  ROUTINE_LIMITS,
  manualRunKey,
  nextScheduledRunAt,
  scheduledRunKey,
  type BotRoutine,
  type BotRoutineActivity,
  type BotRoutineRun,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { withRequestOrigin } from "../access/index.ts";
import { listLiveRuns, runsChanged } from "../agent/index.ts";
import { listBots, readBot } from "../agent-bots/index.ts";
import { readRoutineRecord, listRoutineRecords } from "./routines.ts";
import {
  countQueuedRuns,
  countRecentStarts,
  countRunningRuns,
  insertRoutineRun,
  listRoutineRuns,
  queuedRoutineRuns,
  readRoutineRunByKey,
  claimRoutineRun,
  pruneRoutineRuns,
} from "./runs.ts";
import { updateRoutineRun, runningRoutineRuns } from "./runs.ts";
import {
  createRoutineRecord,
  deleteBotRoutineRecords,
  deleteRoutineRecord,
  dueRoutineRecords,
  patchRoutine,
  setRoutineEnabledRecord,
  updateRoutineRecord,
  type RoutineInput,
} from "./routines.ts";
import { executeRun, markSkippedOrMissed, recoverInterruptedRoutineRuns } from "./runner.ts";

const TICK_MS = 15_000;
const HOUR_MS = 60 * 60 * 1000;

type PrepareAgent = (backend: string) => Promise<void>;

interface RoutineRuntime {
  active: Map<string, Promise<void>>;
  timer?: ReturnType<typeof setInterval>;
  tick?: Promise<void>;
  prepare?: PrepareAgent;
  botChats: Map<string, string>;
}

const host = globalThis as typeof globalThis & {
  projectorAgentRoutines?: RoutineRuntime;
};
const runtime: RoutineRuntime = (host.projectorAgentRoutines ??= {
  active: new Map(),
  botChats: new Map(),
});

export { recoverInterruptedRoutineRuns };
export { runningRoutineRuns };

function notifyChanged(): void {
  runsChanged();
}

async function requireBot(botId: string) {
  const bot = await readBot(botId);
  if (!bot) throw new Error("Бот не найден");
  return bot;
}

export async function listBotRoutines(botId: string): Promise<BotRoutine[]> {
  await requireBot(botId);
  return listRoutineRecords(botId);
}

export async function listBotActivity(botId: string, limit = 50): Promise<BotRoutineActivity[]> {
  await requireBot(botId);
  const names = new Map(listRoutineRecords(botId).map((routine) => [routine.id, routine.name]));
  return listRoutineRuns(botId, undefined, Math.min(Math.max(limit, 1), 200)).map((run) => ({
    ...run,
    kind: "routine" as const,
    ...(names.has(run.routineId) ? { routineName: names.get(run.routineId)! } : {}),
  }));
}

export async function createBotRoutine(botId: string, input: RoutineInput): Promise<BotRoutine> {
  await requireBot(botId);
  const routine = createRoutineRecord(botId, input);
  notifyChanged();
  void tickRoutines().catch(() => {});
  return routine;
}

export async function updateBotRoutine(
  botId: string,
  routineId: string,
  input: RoutineInput,
): Promise<BotRoutine> {
  await requireBot(botId);
  const routine = updateRoutineRecord(botId, routineId, input);
  notifyChanged();
  void tickRoutines().catch(() => {});
  return routine;
}

export async function pauseBotRoutine(botId: string, routineId: string): Promise<BotRoutine> {
  await requireBot(botId);
  const routine = setRoutineEnabledRecord(botId, routineId, false);
  notifyChanged();
  return routine;
}

export async function resumeBotRoutine(botId: string, routineId: string): Promise<BotRoutine> {
  await requireBot(botId);
  const routine = setRoutineEnabledRecord(botId, routineId, true);
  notifyChanged();
  void tickRoutines().catch(() => {});
  return routine;
}

export async function deleteBotRoutine(botId: string, routineId: string): Promise<void> {
  await requireBot(botId);
  deleteRoutineRecord(botId, routineId);
  notifyChanged();
}

export function deleteBotRoutines(botId: string): void {
  deleteBotRoutineRecords(botId);
  notifyChanged();
}

/** Explicit Run now: one waiting run per bot, including this manual occurrence. */
export async function runBotRoutineNow(
  botId: string,
  routineId: string,
  requestId?: string,
): Promise<BotRoutineRun> {
  const bot = await requireBot(botId);
  const routine = readRoutineRecord(routineId, botId);
  if (!routine) throw new Error("Расписание не найдено");
  const id = requestId?.trim().slice(0, 120) || randomUUID();
  const runKey = manualRunKey(routineId, id);
  const existing = readRoutineRunByKey(runKey);
  if (existing) return existing;
  if (countQueuedRuns(botId) >= ROUTINE_LIMITS.queuedPerBot)
    throw new Error("У бота уже есть ожидающий запуск: дождитесь его или приостановите расписание");
  const { run } = insertRoutineRun({
    routineId,
    botId,
    runKey,
    trigger: "manual",
    status: "queued",
    chatId: bot.homeChatId,
  });
  notifyChanged();
  void tickRoutines().catch(() => {});
  return run;
}

const slotText = (at: number) => new Date(at).toISOString();

function materializeDueRoutines(now: number): void {
  for (const routine of dueRoutineRecords(now)) {
    const due = routine.nextRunAt;
    if (due === null || due > now) continue;
    const schedule = routine.schedule;
    const late = now - due > ROUTINE_LIMITS.missedGraceMs;
    const key = scheduledRunKey(routine.id, due);
    const chatId = runtime.botChats.get(routine.botId) ?? "";
    if (!readRoutineRunByKey(key)) {
      if (late) {
        const error = `Пропущено расписание: слот ${slotText(due)}`;
        const { run, inserted } = insertRoutineRun({
          routineId: routine.id,
          botId: routine.botId,
          runKey: key,
          trigger: "schedule",
          scheduledFor: due,
          status: "missed",
          error,
          chatId,
          now,
        });
        if (inserted) markSkippedOrMissed(routine, run, "missed", error, now);
      } else if (countQueuedRuns(routine.botId) >= ROUTINE_LIMITS.queuedPerBot) {
        const error = "Пропущено: у бота уже есть ожидающий запуск";
        const { run, inserted } = insertRoutineRun({
          routineId: routine.id,
          botId: routine.botId,
          runKey: key,
          trigger: "schedule",
          scheduledFor: due,
          status: "skipped",
          error,
          chatId,
          now,
        });
        if (inserted) markSkippedOrMissed(routine, run, "skipped", error, now);
      } else {
        insertRoutineRun({
          routineId: routine.id,
          botId: routine.botId,
          runKey: key,
          trigger: "schedule",
          scheduledFor: due,
          status: "queued",
          chatId,
          now,
        });
      }
    }
    let next: number | null;
    if (schedule.type === "once") next = null;
    else if (schedule.type === "interval") {
      const steps = Math.floor((now - due) / schedule.everyMs) + 1;
      next = due + steps * schedule.everyMs;
    } else next = nextScheduledRunAt(schedule, now);
    patchRoutine(routine.id, { nextRunAt: next }, now);
  }
}

async function refreshBotChats(): Promise<void> {
  runtime.botChats.clear();
  for (const bot of await listBots()) runtime.botChats.set(bot.id, bot.homeChatId);
}

export async function tickRoutines(now = Date.now()): Promise<void> {
  if (runtime.tick) return runtime.tick.then(() => tickRoutines(now));
  const task = (async () => {
    await refreshBotChats().catch(() => {});
    materializeDueRoutines(now);
    const queuedList = queuedRoutineRuns();
    const liveChats = queuedList.length
      ? new Set(
          (await listLiveRuns().catch(() => []))
            .map((run) => run.chat.split(":").at(-1))
            .filter((id): id is string => !!id),
        )
      : new Set<string>();
    for (const queued of queuedList) {
      if (countRunningRuns() >= ROUTINE_LIMITS.totalConcurrency) break;
      if (countRunningRuns(queued.botId) >= ROUTINE_LIMITS.runningPerBot) continue;
      const routine = readRoutineRecord(queued.routineId);
      const bot = await readBot(queued.botId);
      if (!routine || !bot) {
        const error = !bot ? "Бот удалён" : "Расписание удалено";
        updateRoutineRun(queued.id, { status: "skipped", endedAt: now, error });
        if (routine) markSkippedOrMissed(routine, queued, "skipped", error, now);
        continue;
      }
      if (liveChats.has(bot.homeChatId)) continue;
      if (countRecentStarts(queued.botId, now - HOUR_MS) >= ROUTINE_LIMITS.runsPerHour) {
        const error = `Превышен лимит запусков: ${ROUTINE_LIMITS.runsPerHour} в час`;
        updateRoutineRun(queued.id, { status: "skipped", endedAt: now, error });
        markSkippedOrMissed(routine, queued, "skipped", error, now);
        continue;
      }
      const claimed = claimRoutineRun(queued.id, now);
      if (!claimed) continue;
      liveChats.add(bot.homeChatId);
      const runToExecute =
        claimed.chatId === bot.homeChatId
          ? claimed
          : (updateRoutineRun(claimed.id, { chatId: bot.homeChatId }) ?? {
              ...claimed,
              chatId: bot.homeChatId,
            });
      patchRoutine(
        routine.id,
        { lastRunAt: now, lastStatus: "running", lastError: null, lastRunId: claimed.id },
        now,
      );
      const task = withRequestOrigin("local", () =>
        executeRun(runToExecute, routine, bot, runtime.prepare),
      )
        .catch(() => {})
        .finally(() => {
          runtime.active.delete(claimed.id);
          notifyChanged();
          void tickRoutines().catch(() => {});
        });
      runtime.active.set(claimed.id, task);
      notifyChanged();
    }
    pruneRoutineRuns(now);
  })();
  const chained = task.finally(() => {
    if (runtime.tick === chained) runtime.tick = undefined;
  });
  runtime.tick = chained;
  return chained;
}

export async function waitForRoutineRuns(): Promise<void> {
  for (;;) {
    while (runtime.active.size) await Promise.allSettled(runtime.active.values());
    if (runtime.tick) {
      await runtime.tick.catch(() => {});
      continue;
    }
    if (!runtime.active.size) break;
  }
}

/** Starts recovery once and then the periodic scheduler; a second call (HMR) keeps the running timer. */
export function startBotRoutines(prepare?: PrepareAgent, tickMs = TICK_MS): void {
  runtime.prepare = prepare;
  if (runtime.timer !== undefined) return;
  void recoverInterruptedRoutineRuns(Date.now(), new Set(runtime.active.keys()))
    .catch(() => {})
    .then(() => tickRoutines())
    .catch(() => {});
  const timer = setInterval(() => void tickRoutines().catch(() => {}), tickMs);
  timer.unref?.();
  runtime.timer = timer;
}

export function stopBotRoutines(): void {
  if (runtime.timer !== undefined) clearInterval(runtime.timer);
  runtime.timer = undefined;
}
