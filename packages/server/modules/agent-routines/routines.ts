import { randomBytes } from "node:crypto";
import {
  ROUTINE_ID,
  nextScheduledRunAt,
  normalizeRoutineName,
  normalizeRoutinePrompt,
  normalizeRoutineSchedule,
  type BotRoutine,
  type RoutineLastStatus,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { routineDatabase, routineOf, transaction, type RoutineRow } from "./db.ts";
import { NotFoundError } from "../http/index.ts";

export function listRoutineRecords(botId: string): BotRoutine[] {
  const rows = routineDatabase()
    .prepare("SELECT * FROM routines WHERE bot_id = ? ORDER BY created_at")
    .all(botId) as unknown as RoutineRow[];
  return rows.map(routineOf).filter((item): item is BotRoutine => !!item);
}

export function readRoutineRecord(id: string, botId?: string): BotRoutine | undefined {
  if (!ROUTINE_ID.test(id)) return undefined;
  const row = routineDatabase()
    .prepare("SELECT * FROM routines WHERE id = ?")
    .get(id) as unknown as RoutineRow | undefined;
  if (!row || (botId !== undefined && row.bot_id !== botId)) return undefined;
  return routineOf(row);
}

export interface RoutineInput {
  name?: unknown;
  prompt?: unknown;
  schedule?: unknown;
  enabled?: unknown;
}

export function createRoutineRecord(
  botId: string,
  input: RoutineInput,
  now = Date.now(),
): BotRoutine {
  const name = normalizeRoutineName(input.name);
  if (!name) throw new Error("Укажите название расписания");
  const prompt = normalizeRoutinePrompt(input.prompt);
  if (!prompt) throw new Error("Промпт расписания пуст или длиннее 20000 знаков");
  const schedule = normalizeRoutineSchedule(input.schedule);
  if (!schedule) throw new Error("Некорректное расписание");
  if (schedule.type === "once" && schedule.runAt <= now)
    throw new Error("Время одноразового запуска уже прошло");
  const enabled = input.enabled !== false;
  const nextRunAt = enabled ? nextScheduledRunAt(schedule, now) : null;
  const id = `routine-${randomBytes(6).toString("hex")}`;
  routineDatabase()
    .prepare(
      `INSERT INTO routines (
        id, bot_id, name, prompt, schedule, enabled, next_run_at,
        last_status, consecutive_failures, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'never', 0, ?, ?)`,
    )
    .run(id, botId, name, prompt, JSON.stringify(schedule), enabled ? 1 : 0, nextRunAt, now, now);
  return readRoutineRecord(id, botId)!;
}

export function updateRoutineRecord(
  botId: string,
  id: string,
  input: RoutineInput,
  now = Date.now(),
): BotRoutine {
  return transaction(() => {
    const current = readRoutineRecord(id, botId);
    if (!current) throw new NotFoundError("Расписание не найдено");
    const name = input.name === undefined ? current.name : normalizeRoutineName(input.name);
    if (!name) throw new Error("Укажите название расписания");
    const prompt =
      input.prompt === undefined ? current.prompt : normalizeRoutinePrompt(input.prompt);
    if (!prompt) throw new Error("Промпт расписания пуст или длиннее 20000 знаков");
    const schedule =
      input.schedule === undefined ? current.schedule : normalizeRoutineSchedule(input.schedule);
    if (!schedule) throw new Error("Некорректное расписание");
    const enabled = typeof input.enabled === "boolean" ? input.enabled : current.enabled;
    const currentOnce = current.schedule.type === "once" ? current.schedule.runAt : undefined;
    if (schedule.type === "once" && schedule.runAt <= now && schedule.runAt !== currentOnce)
      throw new Error("Время одноразового запуска уже прошло");
    const nextRunAt = enabled ? nextScheduledRunAt(schedule, now) : null;
    routineDatabase()
      .prepare(
        `UPDATE routines SET name = ?, prompt = ?, schedule = ?, enabled = ?, next_run_at = ?,
         consecutive_failures = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        name,
        prompt,
        JSON.stringify(schedule),
        enabled ? 1 : 0,
        nextRunAt,
        input.enabled === true ? 0 : current.consecutiveFailures,
        now,
        id,
      );
    return readRoutineRecord(id, botId)!;
  });
}

export function setRoutineEnabledRecord(
  botId: string,
  id: string,
  enabled: boolean,
  now = Date.now(),
): BotRoutine {
  return transaction(() => {
    const current = readRoutineRecord(id, botId);
    if (!current) throw new NotFoundError("Расписание не найдено");
    if (enabled && current.schedule.type === "once" && current.schedule.runAt <= now)
      throw new Error("Время одноразового запуска уже прошло");
    const nextRunAt = enabled ? nextScheduledRunAt(current.schedule, now) : null;
    routineDatabase()
      .prepare(
        `UPDATE routines SET enabled = ?, next_run_at = ?, consecutive_failures = ?,
         last_error = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        enabled ? 1 : 0,
        nextRunAt,
        enabled ? 0 : current.consecutiveFailures,
        enabled ? null : current.lastError,
        now,
        id,
      );
    if (!enabled) {
      routineDatabase()
        .prepare(
          `UPDATE routine_runs SET status = 'skipped', ended_at = ?, error = ?
           WHERE routine_id = ? AND status = 'queued'`,
        )
        .run(now, "Расписание приостановлено", id);
    }
    return readRoutineRecord(id, botId)!;
  });
}

export function deleteRoutineRecord(botId: string, id: string): void {
  transaction(() => {
    const current = readRoutineRecord(id, botId);
    if (!current) throw new NotFoundError("Расписание не найдено");
    routineDatabase().prepare("DELETE FROM routine_runs WHERE routine_id = ?").run(id);
    routineDatabase().prepare("DELETE FROM routines WHERE id = ?").run(id);
  });
}

export function deleteBotRoutineRecords(botId: string): void {
  transaction(() => {
    routineDatabase().prepare("DELETE FROM routine_runs WHERE bot_id = ?").run(botId);
    routineDatabase().prepare("DELETE FROM routines WHERE bot_id = ?").run(botId);
  });
}

export interface RoutinePatch {
  nextRunAt?: number | null;
  lastRunAt?: number | null;
  lastStatus?: RoutineLastStatus;
  lastError?: string | null;
  lastRunId?: string | null;
  consecutiveFailures?: number;
  enabled?: boolean;
}

export function patchRoutine(
  id: string,
  patch: RoutinePatch,
  now = Date.now(),
): BotRoutine | undefined {
  const fields: string[] = ["updated_at = ?"];
  const values: (string | number | null)[] = [now];
  const add = (column: string, value: string | number | null) => {
    fields.push(`${column} = ?`);
    values.push(value);
  };
  if (patch.nextRunAt !== undefined) add("next_run_at", patch.nextRunAt);
  if (patch.lastRunAt !== undefined) add("last_run_at", patch.lastRunAt);
  if (patch.lastStatus !== undefined) add("last_status", patch.lastStatus);
  if (patch.lastError !== undefined) add("last_error", patch.lastError);
  if (patch.lastRunId !== undefined) add("last_run_id", patch.lastRunId);
  if (patch.consecutiveFailures !== undefined)
    add("consecutive_failures", patch.consecutiveFailures);
  if (patch.enabled !== undefined) add("enabled", patch.enabled ? 1 : 0);
  values.push(id);
  routineDatabase()
    .prepare(`UPDATE routines SET ${fields.join(", ")} WHERE id = ?`)
    .run(...values);
  return readRoutineRecord(id);
}

export function dueRoutineRecords(now: number): BotRoutine[] {
  const rows = routineDatabase()
    .prepare(
      `SELECT * FROM routines WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
       ORDER BY next_run_at, created_at`,
    )
    .all(now) as unknown as RoutineRow[];
  return rows.map(routineOf).filter((item): item is BotRoutine => !!item);
}
