import { mkdirSync } from "node:fs";
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import {
  ROUTINE_ID,
  normalizeRoutineSchedule,
  type BotRoutine,
  type BotRoutineRun,
  type RoutineLastStatus,
  type RoutineRunStatus,
} from "@ai-projector/core/modules/agent-bot/index.ts";

const DB_FILE = () => join(dataDir(), "agent", "routines.sqlite");
let database: DatabaseSync | undefined;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS routines (
    id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    name TEXT NOT NULL,
    prompt TEXT NOT NULL,
    schedule TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    next_run_at INTEGER,
    last_run_at INTEGER,
    last_status TEXT NOT NULL,
    last_error TEXT,
    last_run_id TEXT,
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS routines_bot ON routines (bot_id, created_at);
  CREATE INDEX IF NOT EXISTS routines_due ON routines (enabled, next_run_at);

  CREATE TABLE IF NOT EXISTS routine_runs (
    id TEXT PRIMARY KEY,
    routine_id TEXT NOT NULL,
    bot_id TEXT NOT NULL,
    run_key TEXT NOT NULL UNIQUE,
    trigger TEXT NOT NULL,
    scheduled_for INTEGER,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    ended_at INTEGER,
    error TEXT,
    result_preview TEXT,
    chat_id TEXT NOT NULL,
    agent_run_id TEXT,
    user_turn_id TEXT,
    assistant_turn_id TEXT
  );
  CREATE INDEX IF NOT EXISTS routine_runs_bot ON routine_runs (bot_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS routine_runs_routine ON routine_runs (routine_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS routine_runs_status ON routine_runs (status, created_at);

  CREATE TABLE IF NOT EXISTS bot_wakes (
    id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    trigger TEXT NOT NULL,
    source_id TEXT,
    item_id TEXT,
    dedupe_key TEXT NOT NULL UNIQUE,
    chat_id TEXT NOT NULL,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    fire_at INTEGER NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    started_at INTEGER,
    ended_at INTEGER,
    error TEXT,
    result_preview TEXT,
    agent_run_id TEXT,
    user_turn_id TEXT,
    assistant_turn_id TEXT
  );
  CREATE INDEX IF NOT EXISTS bot_wakes_bot ON bot_wakes (bot_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS bot_wakes_due ON bot_wakes (status, fire_at);
  CREATE INDEX IF NOT EXISTS bot_wakes_kind ON bot_wakes (kind, created_at DESC);

  CREATE TABLE IF NOT EXISTS bot_items (
    id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    chat TEXT NOT NULL,
    title TEXT NOT NULL,
    done_means TEXT NOT NULL,
    status TEXT NOT NULL,
    links TEXT NOT NULL,
    question TEXT,
    questions TEXT NOT NULL,
    comments TEXT NOT NULL,
    revision INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS bot_items_bot ON bot_items (bot_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS bot_items_status ON bot_items (status, updated_at DESC);

  CREATE TABLE IF NOT EXISTS bot_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    project_id TEXT NOT NULL DEFAULT '',
    members TEXT NOT NULL,
    reply_mode TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS bot_groups_updated ON bot_groups (updated_at DESC);

  CREATE TABLE IF NOT EXISTS bot_group_messages (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    group_id TEXT NOT NULL,
    author TEXT NOT NULL,
    content TEXT,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS bot_group_messages_room ON bot_group_messages (group_id, sequence);

  CREATE TABLE IF NOT EXISTS bot_group_turns (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    bot_id TEXT NOT NULL,
    bot_name TEXT NOT NULL,
    agent TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    status TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    tools TEXT NOT NULL DEFAULT '[]',
    parts TEXT NOT NULL DEFAULT '[]',
    error TEXT,
    run_id TEXT,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    ended_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS bot_group_turns_message ON bot_group_turns (message_id, created_at);
  CREATE INDEX IF NOT EXISTS bot_group_turns_group ON bot_group_turns (group_id, status);
`;

export function routineDatabase(): DatabaseSync {
  if (database) return database;
  const file = DB_FILE();
  mkdirSync(join(dataDir(), "agent"), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
  db.exec(SCHEMA);
  if (
    !db
      .prepare("SELECT 1 FROM pragma_table_info('bot_group_messages') WHERE name = 'content'")
      .get()
  ) {
    db.exec("ALTER TABLE bot_group_messages ADD COLUMN content TEXT");
  }
  const groupTurnColumns = new Set(
    (db.prepare("PRAGMA table_info(bot_group_turns)").all() as { name: string }[]).map(
      (column) => column.name,
    ),
  );
  if (!groupTurnColumns.has("tools")) {
    db.exec("ALTER TABLE bot_group_turns ADD COLUMN tools TEXT NOT NULL DEFAULT '[]'");
  }
  if (!groupTurnColumns.has("parts")) {
    db.exec("ALTER TABLE bot_group_turns ADD COLUMN parts TEXT NOT NULL DEFAULT '[]'");
  }
  void chmod(file, 0o600).catch(() => {});
  database = db;
  return db;
}

export function closeRoutineStore(): void {
  database?.close();
  database = undefined;
}

export function transaction<T>(task: () => T): T {
  const db = routineDatabase();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = task();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export interface RoutineRow {
  id: string;
  bot_id: string;
  name: string;
  prompt: string;
  schedule: string;
  enabled: number;
  next_run_at: number | null;
  last_run_at: number | null;
  last_status: string;
  last_error: string | null;
  last_run_id: string | null;
  consecutive_failures: number;
  created_at: number;
  updated_at: number;
}

export interface RunRow {
  id: string;
  routine_id: string;
  bot_id: string;
  run_key: string;
  trigger: string;
  scheduled_for: number | null;
  status: string;
  created_at: number;
  started_at: number | null;
  ended_at: number | null;
  error: string | null;
  result_preview: string | null;
  chat_id: string;
  agent_run_id: string | null;
  user_turn_id: string | null;
  assistant_turn_id: string | null;
}

const RUN_STATUSES: readonly RoutineRunStatus[] = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "missed",
  "interrupted",
  "skipped",
];
const LAST_STATUSES: readonly RoutineLastStatus[] = ["never", ...RUN_STATUSES];

function isRunStatus(value: string): value is RoutineRunStatus {
  return RUN_STATUSES.includes(value as RoutineRunStatus);
}

export function routineOf(row: RoutineRow): BotRoutine | undefined {
  if (!ROUTINE_ID.test(row.id)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.schedule);
  } catch {
    return undefined;
  }
  const schedule = normalizeRoutineSchedule(parsed);
  if (!schedule) return undefined;
  const lastStatus = LAST_STATUSES.includes(row.last_status as RoutineLastStatus)
    ? (row.last_status as RoutineLastStatus)
    : "never";
  return {
    id: row.id,
    botId: row.bot_id,
    name: row.name,
    prompt: row.prompt,
    schedule,
    enabled: row.enabled === 1,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    lastStatus,
    lastError: row.last_error,
    lastRunId: row.last_run_id,
    consecutiveFailures: row.consecutive_failures,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function runOf(row: RunRow): BotRoutineRun | undefined {
  if (!isRunStatus(row.status)) return undefined;
  if (row.trigger !== "schedule" && row.trigger !== "manual") return undefined;
  return {
    id: row.id,
    routineId: row.routine_id,
    botId: row.bot_id,
    runKey: row.run_key,
    trigger: row.trigger,
    scheduledFor: row.scheduled_for,
    status: row.status,
    createdAt: row.created_at,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    error: row.error,
    resultPreview: row.result_preview,
    chatId: row.chat_id,
    agentRunId: row.agent_run_id,
    userTurnId: row.user_turn_id,
    assistantTurnId: row.assistant_turn_id,
  };
}
