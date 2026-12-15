import { randomBytes } from "node:crypto";
import type {
  BotRoutineRun,
  RoutineRunStatus,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { routineDatabase, runOf, type RunRow } from "./db.ts";

export interface NewRunInput {
  routineId: string;
  botId: string;
  runKey: string;
  trigger: "schedule" | "manual";
  scheduledFor?: number | null;
  status: RoutineRunStatus;
  error?: string | null;
  chatId: string;
  now?: number;
}

/** Inserts a run keyed by its deterministic key; a repeated slot returns the existing row. */
export function insertRoutineRun(input: NewRunInput): { run: BotRoutineRun; inserted: boolean } {
  const db = routineDatabase();
  const now = input.now ?? Date.now();
  const id = randomBytes(6).toString("hex");
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO routine_runs (
        id, routine_id, bot_id, run_key, trigger, scheduled_for, status, created_at,
        ended_at, error, chat_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.routineId,
      input.botId,
      input.runKey,
      input.trigger,
      input.scheduledFor ?? null,
      input.status,
      now,
      input.status === "queued" || input.status === "running" ? null : now,
      input.error ?? null,
      input.chatId,
    );
  const row = db
    .prepare("SELECT * FROM routine_runs WHERE run_key = ?")
    .get(input.runKey) as unknown as RunRow;
  return { run: runOf(row)!, inserted: result.changes > 0 };
}

export function readRoutineRun(id: string): BotRoutineRun | undefined {
  const row = routineDatabase()
    .prepare("SELECT * FROM routine_runs WHERE id = ?")
    .get(id) as unknown as RunRow | undefined;
  return row ? runOf(row) : undefined;
}

export function readRoutineRunByKey(runKey: string): BotRoutineRun | undefined {
  const row = routineDatabase()
    .prepare("SELECT * FROM routine_runs WHERE run_key = ?")
    .get(runKey) as unknown as RunRow | undefined;
  return row ? runOf(row) : undefined;
}

export function listRoutineRuns(botId: string, routineId?: string, limit = 50): BotRoutineRun[] {
  const rows = (routineId
    ? routineDatabase()
        .prepare(
          `SELECT * FROM routine_runs WHERE bot_id = ? AND routine_id = ?
             ORDER BY created_at DESC LIMIT ?`,
        )
        .all(botId, routineId, limit)
    : routineDatabase()
        .prepare(`SELECT * FROM routine_runs WHERE bot_id = ? ORDER BY created_at DESC LIMIT ?`)
        .all(botId, limit)) as unknown as RunRow[];
  return rows.map(runOf).filter((item): item is BotRoutineRun => !!item);
}

export function updateRoutineRun(
  id: string,
  patch: Partial<
    Pick<
      BotRoutineRun,
      | "status"
      | "startedAt"
      | "endedAt"
      | "error"
      | "resultPreview"
      | "chatId"
      | "agentRunId"
      | "userTurnId"
      | "assistantTurnId"
    >
  >,
): BotRoutineRun | undefined {
  const fields: string[] = [];
  const values: (string | number | null)[] = [];
  const add = (column: string, value: string | number | null) => {
    fields.push(`${column} = ?`);
    values.push(value);
  };
  if (patch.status !== undefined) add("status", patch.status);
  if (patch.startedAt !== undefined) add("started_at", patch.startedAt);
  if (patch.endedAt !== undefined) add("ended_at", patch.endedAt);
  if (patch.error !== undefined) add("error", patch.error);
  if (patch.resultPreview !== undefined) add("result_preview", patch.resultPreview);
  if (patch.chatId !== undefined) add("chat_id", patch.chatId);
  if (patch.agentRunId !== undefined) add("agent_run_id", patch.agentRunId);
  if (patch.userTurnId !== undefined) add("user_turn_id", patch.userTurnId);
  if (patch.assistantTurnId !== undefined) add("assistant_turn_id", patch.assistantTurnId);
  if (!fields.length) return readRoutineRun(id);
  values.push(id);
  routineDatabase()
    .prepare(`UPDATE routine_runs SET ${fields.join(", ")} WHERE id = ?`)
    .run(...values);
  return readRoutineRun(id);
}

/** Atomically claims a queued run for this process; two ticks cannot start the same row. */
export function claimRoutineRun(id: string, now = Date.now()): BotRoutineRun | undefined {
  const result = routineDatabase()
    .prepare(
      `UPDATE routine_runs SET status = 'running', started_at = ?
       WHERE id = ? AND status = 'queued'`,
    )
    .run(now, id);
  return result.changes ? readRoutineRun(id) : undefined;
}

export function queuedRoutineRuns(limit = 50): BotRoutineRun[] {
  const rows = routineDatabase()
    .prepare(`SELECT * FROM routine_runs WHERE status = 'queued' ORDER BY created_at LIMIT ?`)
    .all(limit) as unknown as RunRow[];
  return rows.map(runOf).filter((item): item is BotRoutineRun => !!item);
}

export function runningRoutineRuns(): BotRoutineRun[] {
  const rows = routineDatabase()
    .prepare("SELECT * FROM routine_runs WHERE status = 'running'")
    .all() as unknown as RunRow[];
  return rows.map(runOf).filter((item): item is BotRoutineRun => !!item);
}

export function countQueuedRuns(botId: string): number {
  const row = routineDatabase()
    .prepare("SELECT COUNT(*) AS n FROM routine_runs WHERE bot_id = ? AND status = 'queued'")
    .get(botId) as { n: number };
  return row.n;
}

export function countRunningRuns(botId?: string): number {
  const row = (
    botId
      ? routineDatabase()
          .prepare("SELECT COUNT(*) AS n FROM routine_runs WHERE bot_id = ? AND status = 'running'")
          .get(botId)
      : routineDatabase()
          .prepare("SELECT COUNT(*) AS n FROM routine_runs WHERE status = 'running'")
          .get()
  ) as { n: number };
  return row.n;
}

export function countRecentStarts(botId: string, since: number): number {
  const row = routineDatabase()
    .prepare(
      `SELECT COUNT(*) AS n FROM routine_runs
       WHERE bot_id = ? AND started_at IS NOT NULL AND started_at >= ?`,
    )
    .get(botId, since) as { n: number };
  return row.n;
}

export function pruneRoutineRuns(now = Date.now()): void {
  const db = routineDatabase();
  db.prepare(
    `DELETE FROM routine_runs
     WHERE status NOT IN ('queued', 'running') AND created_at < ?`,
  ).run(now - 30 * 24 * 60 * 60 * 1000);
  db.prepare(
    `DELETE FROM routine_runs
     WHERE status NOT IN ('queued', 'running') AND id NOT IN (
       SELECT id FROM routine_runs ORDER BY created_at DESC LIMIT 2000
     )`,
  ).run();
}
