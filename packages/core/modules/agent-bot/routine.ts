/** Schedules and limits of a bot's proactive runs, shared by the server, API and page. */

export const ROUTINE_ID = /^routine-[a-f0-9]{12}$/;
export const ROUTINE_LIMITS = {
  name: 80,
  prompt: 20_000,
  /** A recurring interval cannot wake the model more often than once a minute. */
  minIntervalMs: 60_000,
  /** One waiting occurrence per bot: a busy bot never accumulates: a queue of old prompts. */
  queuedPerBot: 1,
  runningPerBot: 1,
  /** Runs executing at once across all bots. */
  totalConcurrency: 2,
  /** Starts of one bot in a rolling hour, manual and scheduled together. */
  runsPerHour: 20,
  /** Failures in a row pause the routine and keep its error visible until resume. */
  consecutiveFailures: 3,
  /** A slot late by more than this is recorded as missed instead of running unexpectedly. */
  missedGraceMs: 10 * 60 * 1000,
} as const;

export type RoutineSchedule =
  | { type: "interval"; everyMs: number }
  | { type: "fixed_time"; timeOfDay: string; weekdays?: number[] }
  | { type: "once"; runAt: number };

export type RoutineRunStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "missed"
  | "interrupted"
  | "skipped";

export type RoutineLastStatus = "never" | RoutineRunStatus;

export interface BotRoutine {
  id: string;
  botId: string;
  name: string;
  prompt: string;
  schedule: RoutineSchedule;
  enabled: boolean;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastStatus: RoutineLastStatus;
  lastError: string | null;
  lastRunId: string | null;
  consecutiveFailures: number;
  createdAt: number;
  updatedAt: number;
}

export interface BotRoutineRun {
  id: string;
  routineId: string;
  botId: string;
  runKey: string;
  trigger: "schedule" | "manual";
  scheduledFor: number | null;
  status: RoutineRunStatus;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  error: string | null;
  resultPreview: string | null;
  chatId: string;
  agentRunId: string | null;
  userTurnId: string | null;
  assistantTurnId: string | null;
}

/** One record of a bot's activity, projected from its routine runs. */
export interface BotRoutineActivity extends BotRoutineRun {
  kind: "routine";
  routineName?: string;
}

const TIME_OF_DAY = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export function parseTimeOfDay(value: unknown): { hour: number; minute: number } | undefined {
  if (typeof value !== "string") return undefined;
  const match = TIME_OF_DAY.exec(value.trim());
  if (!match) return undefined;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function normalizeWeekdays(value: unknown): number[] | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) return null;
  const days = [...new Set(value)];
  if (!days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)) return null;
  if (!days.length || days.length === 7) return undefined;
  return (days as number[]).sort((a, b) => a - b);
}

/** Normalizes a schedule from JSON; an invalid schedule is dropped rather than guessed. */
export function normalizeRoutineSchedule(value: unknown): RoutineSchedule | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  if (input.type === "interval") {
    if (
      typeof input.everyMs !== "number" ||
      !Number.isFinite(input.everyMs) ||
      input.everyMs < ROUTINE_LIMITS.minIntervalMs
    )
      return undefined;
    return { type: "interval", everyMs: Math.round(input.everyMs) };
  }
  if (input.type === "fixed_time") {
    const time = parseTimeOfDay(input.timeOfDay);
    const weekdays = normalizeWeekdays(input.weekdays);
    if (!time || weekdays === null) return undefined;
    return {
      type: "fixed_time",
      timeOfDay: `${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`,
      ...(weekdays ? { weekdays } : {}),
    };
  }
  if (input.type === "once") {
    const runAt =
      typeof input.runAt === "number"
        ? input.runAt
        : typeof input.runAt === "string" && input.runAt.trim()
          ? Date.parse(input.runAt)
          : NaN;
    if (!Number.isFinite(runAt) || runAt <= 0) return undefined;
    return { type: "once", runAt: Math.round(runAt) };
  }
  return undefined;
}

export function normalizeRoutineName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim().replace(/\s+/g, " ").slice(0, ROUTINE_LIMITS.name);
  return name || undefined;
}

export function normalizeRoutinePrompt(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const prompt = value.trim();
  if (!prompt || prompt.length > ROUTINE_LIMITS.prompt) return undefined;
  return prompt;
}

/**
 * The next occurrence strictly after `from`. `fixed_time` is local server wall time and is
 * resolved afresh each day, so a repeated fall-back hour cannot schedule the same slot twice.
 */
export function nextScheduledRunAt(schedule: RoutineSchedule, from: number): number | null {
  if (schedule.type === "interval") return from + schedule.everyMs;
  if (schedule.type === "once") return schedule.runAt > from ? schedule.runAt : null;
  const time = parseTimeOfDay(schedule.timeOfDay);
  if (!time) return null;
  const base = new Date(from);
  for (let offset = 0; offset <= 8; offset++) {
    const candidate = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + offset,
      time.hour,
      time.minute,
      0,
      0,
    ).getTime();
    if (!Number.isFinite(candidate) || candidate <= from) continue;
    if (schedule.weekdays?.length && !schedule.weekdays.includes(new Date(candidate).getDay()))
      continue;
    return candidate;
  }
  return null;
}

/** Deterministic key of one scheduled slot; inserting the same slot twice is a no-op. */
export function scheduledRunKey(routineId: string, scheduledFor: number): string {
  return `${routineId}:schedule:${scheduledFor}`;
}

/** Deterministic key of an explicit run-now request. */
export function manualRunKey(routineId: string, requestId: string): string {
  return `${routineId}:manual:${requestId}`;
}
