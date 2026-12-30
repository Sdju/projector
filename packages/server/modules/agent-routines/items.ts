import { randomBytes } from "node:crypto";
import {
  BOT_ITEM_ID,
  BOT_ITEM_LIMITS,
  botItemStatusLabel,
  normalizeBotItemComments,
  normalizeBotItemDoneMeans,
  normalizeBotItemLinks,
  normalizeBotItemQuestionText,
  normalizeBotItemQuestions,
  normalizeBotItemStatus,
  normalizeBotItemTitle,
  type BotItem,
  type BotItemComment,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { routineDatabase } from "./db.ts";
import { ConflictError, NotFoundError } from "../http/index.ts";

function transaction<T>(task: () => T): T {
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

interface ItemRow {
  id: string;
  bot_id: string;
  project_id: string;
  chat: string;
  title: string;
  done_means: string;
  status: string;
  links: string;
  question: string | null;
  questions: string;
  comments: string;
  revision: number;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
}

function parseJson(value: string, fallback: unknown): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function itemOf(row: ItemRow): BotItem | undefined {
  if (!BOT_ITEM_ID.test(row.id)) return undefined;
  const status = normalizeBotItemStatus(row.status);
  const title = normalizeBotItemTitle(row.title);
  if (!status || !title || !row.bot_id || typeof row.project_id !== "string") return undefined;
  return {
    id: row.id,
    botId: row.bot_id,
    projectId: row.project_id,
    chat: row.chat,
    title,
    doneMeans: normalizeBotItemDoneMeans(row.done_means),
    status,
    links: normalizeBotItemLinks(parseJson(row.links, [])),
    question: normalizeBotItemQuestionText(row.question),
    questions: normalizeBotItemQuestions(parseJson(row.questions, [])),
    comments: normalizeBotItemComments(parseJson(row.comments, [])),
    revision: Number(row.revision) || 1,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    finishedAt: typeof row.finished_at === "number" ? row.finished_at : null,
  };
}

export function listBotItems(botId: string, limit = 200): BotItem[] {
  const rows = routineDatabase()
    .prepare(
      `SELECT * FROM bot_items WHERE bot_id = ? ORDER BY updated_at DESC, created_at DESC LIMIT ?`,
    )
    .all(botId, Math.min(Math.max(Math.trunc(limit) || 200, 1), 500)) as unknown as ItemRow[];
  return rows.map(itemOf).filter((item): item is BotItem => !!item);
}

export function listAllBotItems(limit = 500): BotItem[] {
  const rows = routineDatabase()
    .prepare(`SELECT * FROM bot_items ORDER BY updated_at DESC, created_at DESC LIMIT ?`)
    .all(Math.min(Math.max(Math.trunc(limit) || 500, 1), 1000)) as unknown as ItemRow[];
  return rows.map(itemOf).filter((item): item is BotItem => !!item);
}

export function readBotItem(id: string, botId?: string): BotItem | undefined {
  if (!BOT_ITEM_ID.test(id)) return undefined;
  const row = routineDatabase()
    .prepare("SELECT * FROM bot_items WHERE id = ?")
    .get(id) as unknown as ItemRow | undefined;
  if (!row || (botId !== undefined && row.bot_id !== botId)) return undefined;
  return itemOf(row);
}

export interface BotItemCreateInput {
  title?: unknown;
  doneMeans?: unknown;
  status?: unknown;
  links?: unknown;
  question?: unknown;
  questions?: unknown;
  comment?: unknown;
}

function commentOf(text: string, author: BotItemComment["author"], now: number): BotItemComment {
  return { id: `c-${randomBytes(6).toString("hex")}`, at: now, author, text };
}

export function createBotItemRecord(
  botId: string,
  projectId: string,
  chat: string,
  input: BotItemCreateInput,
  now = Date.now(),
): BotItem {
  const title = normalizeBotItemTitle(input.title);
  if (!title) throw new Error("Укажите название обязательства");
  const status = input.status === undefined ? "planned" : normalizeBotItemStatus(input.status);
  if (!status) throw new Error("Некорректный статус обязательства");
  const question = normalizeBotItemQuestionText(input.question);
  const questions = normalizeBotItemQuestions(input.questions);
  const commentText =
    typeof input.comment === "string" ? input.comment.trim().slice(0, BOT_ITEM_LIMITS.comment) : "";
  const comments = commentText ? [commentOf(commentText, "user", now)] : [];
  const id = `item-${randomBytes(6).toString("hex")}`;
  routineDatabase()
    .prepare(
      `INSERT INTO bot_items (
        id, bot_id, project_id, chat, title, done_means, status, links, question, questions,
        comments, revision, created_at, updated_at, finished_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    )
    .run(
      id,
      botId,
      projectId,
      chat,
      title,
      normalizeBotItemDoneMeans(input.doneMeans),
      status,
      JSON.stringify(normalizeBotItemLinks(input.links)),
      question,
      JSON.stringify(questions),
      JSON.stringify(comments),
      now,
      now,
      status === "done" || status === "canceled" ? now : null,
    );
  return readBotItem(id, botId)!;
}

export interface BotItemUpdateInput {
  title?: unknown;
  doneMeans?: unknown;
  status?: unknown;
  links?: unknown;
  question?: unknown;
  questions?: unknown;
}

export function updateBotItemRecord(
  botId: string,
  id: string,
  input: BotItemUpdateInput,
  now = Date.now(),
): BotItem {
  return transaction(() => {
    const current = readBotItem(id, botId);
    if (!current) throw new NotFoundError("Обязательство не найдено");
    const title = input.title === undefined ? current.title : normalizeBotItemTitle(input.title);
    if (!title) throw new Error("Укажите название обязательства");
    const doneMeans =
      input.doneMeans === undefined
        ? current.doneMeans
        : normalizeBotItemDoneMeans(input.doneMeans);
    const status =
      input.status === undefined ? current.status : normalizeBotItemStatus(input.status);
    if (!status) throw new Error("Некорректный статус обязательства");
    const links = input.links === undefined ? current.links : normalizeBotItemLinks(input.links);
    const leavingQuestion = current.status === "needs-user" && status !== "needs-user";
    const question =
      input.question !== undefined
        ? normalizeBotItemQuestionText(input.question)
        : leavingQuestion
          ? null
          : current.question;
    const questions =
      input.questions !== undefined
        ? normalizeBotItemQuestions(input.questions)
        : leavingQuestion
          ? []
          : current.questions;
    const finishedAt =
      status === "done" || status === "canceled"
        ? (current.finishedAt ?? now)
        : status === current.status
          ? current.finishedAt
          : null;
    routineDatabase()
      .prepare(
        `UPDATE bot_items SET title = ?, done_means = ?, status = ?, links = ?, question = ?,
         questions = ?, revision = ?, updated_at = ?, finished_at = ? WHERE id = ? AND bot_id = ?`,
      )
      .run(
        title,
        doneMeans,
        status,
        JSON.stringify(links),
        question,
        JSON.stringify(questions),
        current.revision + 1,
        now,
        finishedAt,
        id,
        botId,
      );
    return readBotItem(id, botId)!;
  });
}

export function addBotItemCommentRecord(
  botId: string,
  id: string,
  textValue: unknown,
  author: BotItemComment["author"] = "user",
  now = Date.now(),
): BotItem {
  const text = typeof textValue === "string" ? textValue.trim() : "";
  if (!text) throw new Error("Напишите комментарий");
  if (text.length > BOT_ITEM_LIMITS.comment)
    throw new Error(`Комментарий длиннее ${BOT_ITEM_LIMITS.comment} знаков`);
  return transaction(() => {
    const current = readBotItem(id, botId);
    if (!current) throw new NotFoundError("Обязательство не найдено");
    const comments: BotItemComment[] = [
      ...current.comments,
      commentOf(text.slice(0, BOT_ITEM_LIMITS.comment), author, now),
    ].slice(-BOT_ITEM_LIMITS.comments);
    routineDatabase()
      .prepare(
        `UPDATE bot_items SET comments = ?, revision = ?, updated_at = ? WHERE id = ? AND bot_id = ?`,
      )
      .run(JSON.stringify(comments), current.revision + 1, now, id, botId);
    return readBotItem(id, botId)!;
  });
}

/** Answers a needs-user item once: a repeated answer finds it already working and is rejected. */
export function answerBotItemRecord(
  botId: string,
  id: string,
  answer: string,
  now = Date.now(),
): BotItem {
  const text = answer.trim();
  if (!text) throw new Error("Напишите ответ");
  return transaction(() => {
    const current = readBotItem(id, botId);
    if (!current) throw new NotFoundError("Обязательство не найдено");
    if (current.status !== "needs-user")
      throw new ConflictError(
        `${botItemStatusLabel(current.status)}: обязательство не ждёт ответа`,
      );
    const comments: BotItemComment[] = [
      ...current.comments,
      commentOf(text.slice(0, BOT_ITEM_LIMITS.comment), "user", now),
    ].slice(-BOT_ITEM_LIMITS.comments);
    routineDatabase()
      .prepare(
        `UPDATE bot_items SET status = 'working', question = NULL, questions = '[]',
         comments = ?, revision = ?, updated_at = ?, finished_at = NULL WHERE id = ? AND bot_id = ?`,
      )
      .run(JSON.stringify(comments), current.revision + 1, now, id, botId);
    return readBotItem(id, botId)!;
  });
}

export function deleteBotItemRecord(botId: string, id: string): void {
  const result = routineDatabase()
    .prepare("DELETE FROM bot_items WHERE id = ? AND bot_id = ?")
    .run(id, botId);
  if (!result.changes) throw new NotFoundError("Обязательство не найдено");
}

export function moveBotItemRecords(botId: string, projectId: string): void {
  routineDatabase()
    .prepare("UPDATE bot_items SET project_id = ? WHERE bot_id = ?")
    .run(projectId, botId);
}

export function deleteBotItemRecords(botId: string): void {
  routineDatabase().prepare("DELETE FROM bot_items WHERE bot_id = ?").run(botId);
}
