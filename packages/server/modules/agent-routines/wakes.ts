import { randomBytes } from "node:crypto";
import {
  BOT_WAIT_ID,
  isBotWaitStatus,
  type BotWait,
  type BotWaitKind,
  type BotWaitStatus,
  type BotWakeActivity,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { routineDatabase } from "./db.ts";
import { ConflictError } from "../http/index.ts";

export type WakeKind = BotWaitKind | "job" | "item";
export type WakeTrigger = "job" | "wait" | "reminder" | "answer";
export type WakeStatus = BotWaitStatus;

export interface WakeRecord {
  id: string;
  botId: string;
  kind: WakeKind;
  trigger: WakeTrigger;
  sourceId: string | null;
  itemId: string | null;
  dedupeKey: string;
  chatId: string;
  title: string;
  prompt: string;
  fireAt: number;
  status: WakeStatus;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  endedAt: number | null;
  error: string | null;
  resultPreview: string | null;
  agentRunId: string | null;
  userTurnId: string | null;
  assistantTurnId: string | null;
}

type WakeRow = Record<string, string | number | null>;

const KINDS: readonly WakeKind[] = ["wait", "reminder", "job", "item"];
const TRIGGERS: readonly WakeTrigger[] = ["job", "wait", "reminder", "answer"];

const PATCH_COLUMNS = {
  status: "status",
  fireAt: "fire_at",
  chatId: "chat_id",
  title: "title",
  prompt: "prompt",
  startedAt: "started_at",
  endedAt: "ended_at",
  error: "error",
  resultPreview: "result_preview",
  agentRunId: "agent_run_id",
  userTurnId: "user_turn_id",
  assistantTurnId: "assistant_turn_id",
} as const;

type WakePatch = Partial<Pick<WakeRecord, keyof typeof PATCH_COLUMNS>>;

function wakeOf(row: WakeRow): WakeRecord | undefined {
  if (!KINDS.includes(row.kind as WakeKind) || !TRIGGERS.includes(row.trigger as WakeTrigger))
    return undefined;
  if (!isBotWaitStatus(row.status)) return undefined;
  return {
    id: String(row.id),
    botId: String(row.bot_id),
    kind: row.kind as WakeKind,
    trigger: row.trigger as WakeTrigger,
    sourceId: row.source_id as string | null,
    itemId: row.item_id as string | null,
    dedupeKey: String(row.dedupe_key),
    chatId: String(row.chat_id),
    title: String(row.title),
    prompt: String(row.prompt),
    fireAt: Number(row.fire_at),
    status: row.status,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    startedAt: row.started_at as number | null,
    endedAt: row.ended_at as number | null,
    error: row.error as string | null,
    resultPreview: row.result_preview as string | null,
    agentRunId: row.agent_run_id as string | null,
    userTurnId: row.user_turn_id as string | null,
    assistantTurnId: row.assistant_turn_id as string | null,
  };
}

function queryWakes(sql: string, ...params: (string | number)[]): WakeRecord[] {
  const rows = routineDatabase()
    .prepare(sql)
    .all(...params) as unknown as WakeRow[];
  return rows.map(wakeOf).filter((wake): wake is WakeRecord => !!wake);
}

export function waitOfWake(wake: WakeRecord): BotWait {
  const { trigger: _t, sourceId: _s, dedupeKey: _d, title: _ti, ...rest } = wake;
  return { ...rest, kind: wake.kind === "reminder" ? "reminder" : "wait" };
}

export function activityOfWake(wake: WakeRecord): BotWakeActivity {
  return { ...waitOfWake(wake), kind: wake.kind, title: wake.title, trigger: wake.trigger };
}

export interface NewWakeInput {
  id?: string;
  botId: string;
  kind: WakeKind;
  trigger: WakeTrigger;
  sourceId?: string | null;
  itemId?: string | null;
  dedupeKey: string;
  chatId: string;
  title: string;
  prompt: string;
  fireAt: number;
  status: WakeStatus;
  error?: string | null;
  now?: number;
}

/** Inserts a wake keyed by its deterministic key; a repeated event returns the existing row. */
export function insertWake(input: NewWakeInput): { wake: WakeRecord; inserted: boolean } {
  const db = routineDatabase();
  const now = input.now ?? Date.now();
  const prefix = input.kind === "wait" || input.kind === "reminder" ? "wait" : "wake";
  const id = input.id ?? `${prefix}-${randomBytes(6).toString("hex")}`;
  const open =
    input.status === "pending" || input.status === "queued" || input.status === "running";
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO bot_wakes (
        id, bot_id, kind, trigger, source_id, item_id, dedupe_key, chat_id, title, prompt,
        fire_at, status, created_at, updated_at, ended_at, error
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.botId,
      input.kind,
      input.trigger,
      input.sourceId ?? null,
      input.itemId ?? null,
      input.dedupeKey,
      input.chatId,
      input.title,
      input.prompt,
      input.fireAt,
      input.status,
      now,
      now,
      open ? null : now,
      input.error ?? null,
    );
  const row = db
    .prepare("SELECT * FROM bot_wakes WHERE dedupe_key = ?")
    .get(input.dedupeKey) as unknown as WakeRow;
  return { wake: wakeOf(row)!, inserted: result.changes > 0 };
}

export function readWake(id: string): WakeRecord | undefined {
  const row = routineDatabase()
    .prepare("SELECT * FROM bot_wakes WHERE id = ?")
    .get(id) as unknown as WakeRow | undefined;
  return row ? wakeOf(row) : undefined;
}

export function readWakeByKey(key: string): WakeRecord | undefined {
  const row = routineDatabase()
    .prepare("SELECT * FROM bot_wakes WHERE dedupe_key = ?")
    .get(key) as unknown as WakeRow | undefined;
  return row ? wakeOf(row) : undefined;
}

const cap = (limit: number, max = 200) => Math.min(Math.max(Math.trunc(limit) || 50, 1), max);

export const listBotWaits = (botId: string, limit = 50): BotWait[] =>
  queryWakes(
    `SELECT * FROM bot_wakes WHERE bot_id = ? AND kind IN ('wait', 'reminder')
     ORDER BY created_at DESC LIMIT ?`,
    botId,
    cap(limit),
  ).map(waitOfWake);

export const listBotWakes = (botId: string, limit = 50): WakeRecord[] =>
  queryWakes(
    `SELECT * FROM bot_wakes WHERE bot_id = ? ORDER BY created_at DESC LIMIT ?`,
    botId,
    cap(limit),
  );

export const duePendingWakes = (now: number): WakeRecord[] =>
  queryWakes(
    `SELECT * FROM bot_wakes WHERE status = 'pending' AND fire_at <= ? ORDER BY fire_at, created_at`,
    now,
  );

export const queuedWakes = (limit = 50): WakeRecord[] =>
  queryWakes(
    `SELECT * FROM bot_wakes WHERE status = 'queued' ORDER BY fire_at, created_at LIMIT ?`,
    limit,
  );

export const runningWakes = (): WakeRecord[] =>
  queryWakes("SELECT * FROM bot_wakes WHERE status = 'running'");

export function claimWake(id: string, now = Date.now()): WakeRecord | undefined {
  const { changes } = routineDatabase()
    .prepare(
      `UPDATE bot_wakes SET status = 'running', started_at = ?, updated_at = ?
       WHERE id = ? AND status = 'queued'`,
    )
    .run(now, now, id);
  return changes ? readWake(id) : undefined;
}

export function updateWake(id: string, patch: WakePatch, now = Date.now()): WakeRecord | undefined {
  const fields: string[] = ["updated_at = ?"];
  const values: (string | number | null)[] = [now];
  for (const [key, column] of Object.entries(PATCH_COLUMNS)) {
    const value = patch[key as keyof WakePatch];
    if (value !== undefined) {
      fields.push(`${column} = ?`);
      values.push(value);
    }
  }
  values.push(id);
  routineDatabase()
    .prepare(`UPDATE bot_wakes SET ${fields.join(", ")} WHERE id = ?`)
    .run(...values);
  return readWake(id);
}

export function countRunningWakes(botId?: string): number {
  const row = (
    botId
      ? routineDatabase()
          .prepare("SELECT COUNT(*) AS n FROM bot_wakes WHERE bot_id = ? AND status = 'running'")
          .get(botId)
      : routineDatabase()
          .prepare("SELECT COUNT(*) AS n FROM bot_wakes WHERE status = 'running'")
          .get()
  ) as { n: number };
  return row.n;
}

export function countRecentWakeStarts(botId: string, since: number): number {
  const row = routineDatabase()
    .prepare(
      `SELECT COUNT(*) AS n FROM bot_wakes
       WHERE bot_id = ? AND started_at IS NOT NULL AND started_at >= ?`,
    )
    .get(botId, since) as { n: number };
  return row.n;
}

export function cancelBotWaitRecord(
  botId: string,
  id: string,
  now = Date.now(),
): BotWait | undefined {
  if (!BOT_WAIT_ID.test(id)) return undefined;
  const wake = readWake(id);
  if (!wake || wake.botId !== botId || (wake.kind !== "wait" && wake.kind !== "reminder"))
    return undefined;
  if (wake.status === "running") throw new ConflictError("Ожидание уже выполняется");
  if (wake.status !== "pending" && wake.status !== "queued")
    throw new ConflictError("Ожидание уже завершено");
  const updated = updateWake(id, { status: "canceled", endedAt: now, error: "Отменено" }, now);
  return updated ? waitOfWake(updated) : undefined;
}

export function deleteBotWakeRecords(botId: string): void {
  routineDatabase().prepare("DELETE FROM bot_wakes WHERE bot_id = ?").run(botId);
}

export function pruneWakes(now = Date.now()): void {
  const db = routineDatabase();
  const closed = `status NOT IN ('pending', 'queued', 'running')`;
  db.prepare(`DELETE FROM bot_wakes WHERE ${closed} AND created_at < ?`).run(
    now - 30 * 24 * 60 * 60 * 1000,
  );
  db.prepare(
    `DELETE FROM bot_wakes WHERE ${closed} AND id NOT IN (
       SELECT id FROM bot_wakes ORDER BY created_at DESC LIMIT 2000
     )`,
  ).run();
}
