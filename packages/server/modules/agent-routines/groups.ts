import { randomBytes, randomUUID } from "node:crypto";
import {
  BOT_GROUP_LIMITS,
  normalizeBotGroupName,
  normalizeBotGroupReplyMode,
  type BotGroup,
  type BotGroupMember,
  type BotGroupReplyMode,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { routineDatabase, transaction } from "./db.ts";

export {
  activeBotGroupTurnRecords,
  appendBotGroupMessage,
  listBotGroupMessages,
  readBotGroupMessage,
  updateBotGroupTurn,
  type NewGroupTurnInput,
} from "./group-messages.ts";

interface GroupRow {
  id: string;
  name: string;
  project_id: string;
  members: string;
  reply_mode: string;
  revision: number;
  created_at: number;
  updated_at: number;
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToGroup(row: GroupRow): BotGroup {
  const members = parseJson<BotGroupMember[]>(row.members, []).filter(
    (item) =>
      item &&
      typeof item.botId === "string" &&
      typeof item.chatId === "string" &&
      typeof item.joinedAt === "number",
  );
  const replyMode = normalizeBotGroupReplyMode(
    parseJson<unknown>(row.reply_mode, { kind: "mentions" }),
    members.map((item) => item.botId),
  );
  return {
    id: row.id,
    name: row.name,
    ...(row.project_id ? { projectId: row.project_id } : {}),
    members,
    replyMode,
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listBotGroupRecords(): BotGroup[] {
  const rows = routineDatabase()
    .prepare("SELECT * FROM bot_groups ORDER BY updated_at DESC, created_at DESC")
    .all() as unknown as GroupRow[];
  return rows.map(rowToGroup);
}

export function readBotGroupRecord(id: string): BotGroup | undefined {
  const row = routineDatabase()
    .prepare("SELECT * FROM bot_groups WHERE id = ?")
    .get(id) as unknown as GroupRow | undefined;
  return row ? rowToGroup(row) : undefined;
}

export interface CreateBotGroupInput {
  name: unknown;
  projectId?: string;
  memberBotIds: readonly string[];
  replyMode?: unknown;
}

export function createBotGroupRecord(input: CreateBotGroupInput, now = Date.now()): BotGroup {
  const name = normalizeBotGroupName(input.name);
  if (!name) throw new Error("Укажите название общего чата");
  const uniqueIds = [...new Set(input.memberBotIds.map((id) => id.trim()).filter(Boolean))].slice(
    0,
    BOT_GROUP_LIMITS.members,
  );
  if (uniqueIds.length === 0) throw new Error("Выберите хотя бы одного бота для общего чата");
  const members: BotGroupMember[] = uniqueIds.map((botId) => ({
    botId,
    chatId: randomUUID(),
    joinedAt: now,
  }));
  const replyMode = normalizeBotGroupReplyMode(input.replyMode, uniqueIds);
  const projectId = input.projectId?.trim() ?? "";
  const id = `grp-${randomBytes(6).toString("hex")}`;
  routineDatabase()
    .prepare(
      `INSERT INTO bot_groups (id, name, project_id, members, reply_mode, revision, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(id, name, projectId, JSON.stringify(members), JSON.stringify(replyMode), now, now);
  return {
    id,
    name,
    ...(projectId ? { projectId } : {}),
    members,
    replyMode,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  };
}

export interface UpdateBotGroupInput {
  name?: unknown;
  memberBotIds?: readonly string[];
  replyMode?: unknown;
}

export function updateBotGroupRecord(
  id: string,
  patch: UpdateBotGroupInput,
  now = Date.now(),
): BotGroup {
  return transaction(() => {
    const current = readBotGroupRecord(id);
    if (!current) throw new Error("Общий чат не найден");
    const name = patch.name !== undefined ? normalizeBotGroupName(patch.name) : current.name;
    if (!name) throw new Error("Укажите название общего чата");

    let members = current.members;
    if (patch.memberBotIds !== undefined) {
      const uniqueIds = [
        ...new Set(patch.memberBotIds.map((botId) => botId.trim()).filter(Boolean)),
      ].slice(0, BOT_GROUP_LIMITS.members);
      if (uniqueIds.length === 0) throw new Error("В общем чате должен остаться хотя бы один бот");
      const existing = new Map(current.members.map((member) => [member.botId, member]));
      members = uniqueIds.map(
        (botId) => existing.get(botId) ?? { botId, chatId: randomUUID(), joinedAt: now },
      );
    }
    const memberIds = members.map((member) => member.botId);
    const replyMode =
      patch.replyMode !== undefined
        ? normalizeBotGroupReplyMode(patch.replyMode, memberIds)
        : normalizeBotGroupReplyMode(current.replyMode, memberIds);
    const revision = current.revision + 1;
    routineDatabase()
      .prepare(
        `UPDATE bot_groups SET name = ?, members = ?, reply_mode = ?, revision = ?, updated_at = ? WHERE id = ?`,
      )
      .run(name, JSON.stringify(members), JSON.stringify(replyMode), revision, now, id);
    return {
      ...current,
      name,
      members,
      replyMode,
      revision,
      updatedAt: now,
    };
  });
}

export function deleteBotGroupRecord(id: string): boolean {
  return transaction(() => {
    const db = routineDatabase();
    db.prepare("DELETE FROM bot_group_turns WHERE group_id = ?").run(id);
    db.prepare("DELETE FROM bot_group_messages WHERE group_id = ?").run(id);
    const result = db.prepare("DELETE FROM bot_groups WHERE id = ?").run(id);
    return Number(result.changes) > 0;
  });
}

function removeBotFromGroupInTx(
  groupId: string,
  botId: string,
  now: number,
): BotGroupMember | undefined {
  const group = readBotGroupRecord(groupId);
  if (!group) return undefined;
  const removed = group.members.find((member) => member.botId === botId);
  if (!removed) return undefined;
  const members = group.members.filter((member) => member.botId !== botId);
  const replyMode: BotGroupReplyMode =
    group.replyMode.kind === "bot" && group.replyMode.botId === botId
      ? { kind: "mentions" }
      : group.replyMode;
  routineDatabase()
    .prepare(
      "UPDATE bot_groups SET members = ?, reply_mode = ?, revision = ?, updated_at = ? WHERE id = ?",
    )
    .run(JSON.stringify(members), JSON.stringify(replyMode), group.revision + 1, now, group.id);
  return removed;
}

export function removeBotFromGroupRecord(
  groupId: string,
  botId: string,
  now = Date.now(),
): BotGroupMember | undefined {
  return transaction(() => removeBotFromGroupInTx(groupId, botId, now));
}

export function removeBotFromGroupRecords(botId: string, now = Date.now()): void {
  transaction(() => {
    for (const group of listBotGroupRecords()) {
      removeBotFromGroupInTx(group.id, botId, now);
    }
  });
}
