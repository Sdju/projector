import {
  BOT_GROUP_LIMITS,
  type BotGroupAuthor,
  type BotGroupMessage,
  type BotGroupPart,
  type BotGroupTool,
  type BotGroupTurn,
  type BotGroupTurnStatus,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { routineDatabase, transaction } from "./db.ts";

interface MessageRow {
  sequence: number;
  id: string;
  group_id: string;
  author: string;
  content: string | null;
  text: string;
  created_at: number;
}

interface TurnRow {
  id: string;
  message_id: string;
  group_id: string;
  bot_id: string;
  bot_name: string;
  agent: string;
  chat_id: string;
  status: string;
  text: string;
  tools: string;
  parts: string;
  error: string | null;
  run_id: string | null;
  created_at: number;
  started_at: number | null;
  ended_at: number | null;
}

const TURN_STATUSES: readonly BotGroupTurnStatus[] = [
  "queued",
  "running",
  "done",
  "error",
  "stopped",
];

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToTurn(row: TurnRow): BotGroupTurn {
  const status = TURN_STATUSES.includes(row.status as BotGroupTurnStatus)
    ? (row.status as BotGroupTurnStatus)
    : "error";
  return {
    id: row.id,
    messageId: row.message_id,
    groupId: row.group_id,
    botId: row.bot_id,
    botName: row.bot_name,
    agent: row.agent,
    chatId: row.chat_id,
    status,
    text: row.text,
    tools: parseJson<BotGroupTool[]>(row.tools, []),
    parts: parseJson<BotGroupPart[]>(row.parts, []),
    ...(row.error ? { error: row.error } : {}),
    ...(row.run_id ? { runId: row.run_id } : {}),
    createdAt: row.created_at,
    ...(row.started_at !== null ? { startedAt: row.started_at } : {}),
    ...(row.ended_at !== null ? { endedAt: row.ended_at } : {}),
  };
}

export function listBotGroupMessages(
  groupId: string,
  limit: number = BOT_GROUP_LIMITS.historyMessages,
  beforeSequence?: number,
): BotGroupMessage[] {
  const db = routineDatabase();
  const rows = (beforeSequence !== undefined
    ? db
        .prepare(
          `SELECT * FROM (
               SELECT * FROM bot_group_messages WHERE group_id = ? AND sequence < ? ORDER BY sequence DESC LIMIT ?
             ) ORDER BY sequence ASC`,
        )
        .all(groupId, beforeSequence, limit)
    : db
        .prepare(
          `SELECT * FROM (
               SELECT * FROM bot_group_messages WHERE group_id = ? ORDER BY sequence DESC LIMIT ?
             ) ORDER BY sequence ASC`,
        )
        .all(groupId, limit)) as unknown as MessageRow[];
  if (rows.length === 0) return [];
  const placeholders = rows.map(() => "?").join(",");
  const turnRows = db
    .prepare(
      `SELECT * FROM bot_group_turns WHERE message_id IN (${placeholders}) ORDER BY created_at ASC`,
    )
    .all(...rows.map((row) => row.id)) as unknown as TurnRow[];
  const byMessage = new Map<string, BotGroupTurn[]>();
  for (const turn of turnRows.map(rowToTurn)) {
    const list = byMessage.get(turn.messageId);
    if (list) list.push(turn);
    else byMessage.set(turn.messageId, [turn]);
  }
  return rows.map((row) => ({
    id: row.id,
    sequence: row.sequence,
    groupId: row.group_id,
    ...(row.content
      ? { content: parseJson<NonNullable<BotGroupMessage["content"]>>(row.content, []) }
      : {}),
    author: parseJson<BotGroupAuthor>(row.author, { kind: "owner" }),
    text: row.text,
    createdAt: row.created_at,
    turns: byMessage.get(row.id) ?? [],
  }));
}

export function readBotGroupMessage(messageId: string): BotGroupMessage | undefined {
  const db = routineDatabase();
  const row = db
    .prepare("SELECT * FROM bot_group_messages WHERE id = ?")
    .get(messageId) as unknown as MessageRow | undefined;
  if (!row) return undefined;
  const turnRows = db
    .prepare("SELECT * FROM bot_group_turns WHERE message_id = ? ORDER BY created_at ASC")
    .all(messageId) as unknown as TurnRow[];
  return {
    id: row.id,
    sequence: row.sequence,
    groupId: row.group_id,
    ...(row.content
      ? { content: parseJson<NonNullable<BotGroupMessage["content"]>>(row.content, []) }
      : {}),
    author: parseJson<BotGroupAuthor>(row.author, { kind: "owner" }),
    text: row.text,
    createdAt: row.created_at,
    turns: turnRows.map(rowToTurn),
  };
}

export interface NewGroupTurnInput {
  id: string;
  botId: string;
  botName: string;
  agent: string;
  chatId: string;
  status: BotGroupTurnStatus;
  error?: string;
}

export function appendBotGroupMessage(input: {
  id: string;
  groupId: string;
  author: BotGroupAuthor;
  content?: BotGroupMessage["content"];
  text: string;
  createdAt: number;
  turns: NewGroupTurnInput[];
}): BotGroupMessage {
  return transaction(() => {
    const db = routineDatabase();
    const inserted = db
      .prepare(
        `INSERT INTO bot_group_messages (id, group_id, author, text, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.groupId,
        JSON.stringify(input.author),
        input.text,
        input.content ? JSON.stringify(input.content) : null,
        input.createdAt,
      );
    const sequence = Number(inserted.lastInsertRowid);
    const turns: BotGroupTurn[] = [];
    for (const turn of input.turns) {
      const endedAt = turn.status === "error" ? input.createdAt : null;
      db.prepare(
        `INSERT INTO bot_group_turns
           (id, message_id, group_id, bot_id, bot_name, agent, chat_id, status, text, error, run_id, created_at, started_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, NULL, ?, NULL, ?)`,
      ).run(
        turn.id,
        input.id,
        input.groupId,
        turn.botId,
        turn.botName,
        turn.agent,
        turn.chatId,
        turn.status,
        turn.error ?? null,
        input.createdAt,
        endedAt,
      );
      turns.push({
        id: turn.id,
        messageId: input.id,
        groupId: input.groupId,
        botId: turn.botId,
        botName: turn.botName,
        agent: turn.agent,
        chatId: turn.chatId,
        status: turn.status,
        text: "",
        ...(turn.error ? { error: turn.error } : {}),
        createdAt: input.createdAt,
        ...(endedAt !== null ? { endedAt } : {}),
      });
    }
    db.prepare("UPDATE bot_groups SET updated_at = ? WHERE id = ?").run(
      input.createdAt,
      input.groupId,
    );
    return {
      id: input.id,
      sequence,
      groupId: input.groupId,
      author: input.author,
      content: input.content,
      text: input.text,
      createdAt: input.createdAt,
      turns,
    };
  });
}

export function updateBotGroupTurn(
  turnId: string,
  patch: {
    agent?: string;
    status?: BotGroupTurnStatus;
    text?: string;
    tools?: BotGroupTool[];
    parts?: BotGroupPart[];
    error?: string | null;
    runId?: string | null;
    startedAt?: number | null;
    endedAt?: number | null;
  },
): void {
  const fields: string[] = [];
  const values: (string | number | null)[] = [];
  if (patch.agent !== undefined) {
    fields.push("agent = ?");
    values.push(patch.agent);
  }
  if (patch.status !== undefined) {
    fields.push("status = ?");
    values.push(patch.status);
  }
  if (patch.text !== undefined) {
    fields.push("text = ?");
    values.push(patch.text);
  }
  if (patch.tools !== undefined) {
    fields.push("tools = ?");
    values.push(JSON.stringify(patch.tools));
  }
  if (patch.parts !== undefined) {
    fields.push("parts = ?");
    values.push(JSON.stringify(patch.parts));
  }
  if (patch.error !== undefined) {
    fields.push("error = ?");
    values.push(patch.error);
  }
  if (patch.runId !== undefined) {
    fields.push("run_id = ?");
    values.push(patch.runId);
  }
  if (patch.startedAt !== undefined) {
    fields.push("started_at = ?");
    values.push(patch.startedAt);
  }
  if (patch.endedAt !== undefined) {
    fields.push("ended_at = ?");
    values.push(patch.endedAt);
  }
  if (fields.length === 0) return;
  values.push(turnId);
  routineDatabase()
    .prepare(`UPDATE bot_group_turns SET ${fields.join(", ")} WHERE id = ?`)
    .run(...values);
}

export function activeBotGroupTurnRecords(): BotGroupTurn[] {
  const rows = routineDatabase()
    .prepare("SELECT * FROM bot_group_turns WHERE status IN ('queued', 'running')")
    .all() as unknown as TurnRow[];
  return rows.map(rowToTurn);
}
