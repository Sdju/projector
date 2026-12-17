import { ROUTINE_LIMITS } from "@ai-projector/core/modules/agent-bot/index.ts";
import { withRequestOrigin } from "../access/index.ts";
import { listJobs } from "../agent/index.ts";
import { readBot } from "../agent-bots/index.ts";
import { enqueueFinishedJobWakes } from "./job-wakes.ts";
import { countRecentStarts, countRunningRuns } from "./runs.ts";
import { executeWake } from "./runner.ts";
import {
  claimWake,
  countRecentWakeStarts,
  countRunningWakes,
  duePendingWakes,
  queuedWakes,
  updateWake,
} from "./wakes.ts";

type PrepareAgent = (backend: string) => Promise<void>;

const HOUR_MS = 60 * 60 * 1000;

export async function syncFinishedJobWakes(): Promise<number> {
  const jobs = await listJobs();
  return enqueueFinishedJobWakes(jobs);
}

/** Moves a due one-shot wake to the queue; a slot late by more than the grace window is missed. */
export function materializeDueWakes(now: number): void {
  for (const wake of duePendingWakes(now)) {
    if (now - wake.fireAt > ROUTINE_LIMITS.missedGraceMs) {
      updateWake(
        wake.id,
        {
          status: "missed",
          endedAt: now,
          error: `Пропущено ожидание: ${new Date(wake.fireAt).toISOString()}`,
        },
        now,
      );
      continue;
    }
    updateWake(wake.id, { status: "queued" }, now);
  }
}

export async function scheduleQueuedWakes(options: {
  now: number;
  liveChats: Set<string>;
  active: Map<string, Promise<void>>;
  prepare?: PrepareAgent;
  notify: () => void;
  tick: () => Promise<void>;
}): Promise<void> {
  const { now, liveChats, active, prepare, notify, tick } = options;
  for (const queued of queuedWakes()) {
    if (countRunningRuns() + countRunningWakes() >= ROUTINE_LIMITS.totalConcurrency) break;
    if (
      countRunningRuns(queued.botId) + countRunningWakes(queued.botId) >=
      ROUTINE_LIMITS.runningPerBot
    )
      continue;
    const bot = await readBot(queued.botId);
    if (!bot) {
      updateWake(queued.id, { status: "skipped", endedAt: now, error: "Бот удалён" }, now);
      notify();
      continue;
    }
    if (bot.paused) {
      updateWake(queued.id, { status: "skipped", endedAt: now, error: "Бот на паузе" }, now);
      notify();
      continue;
    }
    if (liveChats.has(bot.homeChatId)) continue;
    const recent =
      countRecentStarts(queued.botId, now - HOUR_MS) +
      countRecentWakeStarts(queued.botId, now - HOUR_MS);
    if (recent >= ROUTINE_LIMITS.runsPerHour) {
      updateWake(
        queued.id,
        {
          status: "skipped",
          endedAt: now,
          error: `Превышен лимит запусков: ${ROUTINE_LIMITS.runsPerHour} в час`,
        },
        now,
      );
      notify();
      continue;
    }
    const claimed = claimWake(queued.id, now);
    if (!claimed) continue;
    liveChats.add(bot.homeChatId);
    const task = withRequestOrigin("local", () => executeWake(claimed, bot, prepare))
      .catch(() => {})
      .finally(() => {
        active.delete(claimed.id);
        notify();
        void tick().catch(() => {});
      });
    active.set(claimed.id, task);
    notify();
  }
}
