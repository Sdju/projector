import {
  BOT_GROUP_ID,
  BOT_GROUP_LIMITS,
  BOT_ID,
  botAllowsProject,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { listBots } from "../../modules/agent-bots/index.ts";
import {
  createBotGroupRecord,
  deleteBotGroupWithStop,
  listBotGroupMessages,
  listBotGroupRecords,
  readBotGroupRecord,
  sendBotGroupMessage,
  stopBotGroupTurns,
  updateBotGroupWithStop,
} from "../../modules/agent-routines/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { loadProjects } from "../../modules/projects/index.ts";
import { asString, readBody } from "../../modules/transport/index.ts";

const route = createRouteBuilder({
  access: "read",
  denied: "Общие чаты ботов доступны только со страницы Projector",
});

function groupById(id: string) {
  const group = BOT_GROUP_ID.test(id) ? readBotGroupRecord(id) : undefined;
  if (!group) throw new HttpError(404, "Общий чат не найден");
  return group;
}

async function assertProject(id: string): Promise<void> {
  if (!(await loadProjects()).some((project) => project.id === id))
    throw new HttpError(400, "Проект общего чата не найден");
}

async function validateMemberBotIds(value: unknown, projectId?: string): Promise<string[]> {
  if (!Array.isArray(value)) throw new HttpError(400, "Укажите список участников memberBotIds");
  const ids = [
    ...new Set(
      value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
  if (ids.length === 0) throw new HttpError(400, "Выберите хотя бы одного бота для общего чата");
  if (ids.length > BOT_GROUP_LIMITS.members) {
    throw new HttpError(400, `Максимум участников общего чата: ${BOT_GROUP_LIMITS.members}`);
  }
  const botsById = new Map((await listBots()).map((bot) => [bot.id, bot]));
  for (const id of ids) {
    const bot = BOT_ID.test(id) ? botsById.get(id) : undefined;
    if (!bot) throw new HttpError(400, `Бот не найден: ${id}`);
    if (!botAllowsProject(bot, projectId)) {
      throw new HttpError(400, `Бот «${bot.name}» не имеет доступа к проекту этого общего чата`);
    }
  }
  return ids;
}

function validateReplyMode(value: unknown, memberBotIds: readonly string[]): void {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "Некорректный режим ответа replyMode");
  }
  const row = value as Record<string, unknown>;
  if (row.kind === "mentions" || row.kind === "all") return;
  if (row.kind === "bot" && typeof row.botId === "string" && row.botId.trim()) {
    if (!memberBotIds.includes(row.botId.trim())) {
      throw new HttpError(400, "Бот по умолчанию должен состоять в общем чате");
    }
    return;
  }
  throw new HttpError(400, "Некорректный режим ответа replyMode");
}

export const routes = [
  route({
    method: "GET",
    path: "/api/agent/bot-groups",
    handler: () => ({ groups: listBotGroupRecords() }),
  }),
  route({
    method: "POST",
    path: "/api/agent/bot-groups",
    access: "write",
    status: 201,
    body: true,
    handler: async ({ body }) => {
      const projectId = asString(body.projectId);
      if (projectId) await assertProject(projectId);
      const memberBotIds = await validateMemberBotIds(body.memberBotIds, projectId || undefined);
      validateReplyMode(body.replyMode, memberBotIds);
      const group = createBotGroupRecord({
        name: body.name,
        ...(projectId ? { projectId } : {}),
        memberBotIds,
        replyMode: body.replyMode,
      });
      return { group, groups: listBotGroupRecords() };
    },
  }),
  route({
    method: "GET",
    path: "/api/agent/bot-groups/:id",
    handler: ({ params }) => ({ group: groupById(params.id!) }),
  }),
  route({
    method: "PUT",
    path: "/api/agent/bot-groups/:id",
    access: "write",
    body: true,
    handler: async ({ params, body }) => {
      const id = params.id!;
      const existing = groupById(id);
      const memberBotIds =
        body.memberBotIds !== undefined
          ? await validateMemberBotIds(body.memberBotIds, existing.projectId)
          : undefined;
      validateReplyMode(
        body.replyMode,
        memberBotIds ?? existing.members.map((member) => member.botId),
      );
      const group = await updateBotGroupWithStop(id, {
        name: body.name,
        memberBotIds,
        replyMode: body.replyMode,
      });
      return { group, groups: listBotGroupRecords() };
    },
  }),
  route({
    method: "DELETE",
    path: "/api/agent/bot-groups/:id",
    access: "write",
    handler: async ({ params }) => {
      const id = params.id!;
      groupById(id);
      await deleteBotGroupWithStop(id);
      return { groups: listBotGroupRecords() };
    },
  }),
  route({
    method: "GET",
    path: "/api/agent/bot-groups/:id/messages",
    handler: ({ params, url }) => {
      const id = params.id!;
      const group = groupById(id);
      const rawLimit = Number(url.searchParams.get("limit"));
      const limit =
        Number.isInteger(rawLimit) && rawLimit > 0
          ? Math.min(rawLimit, 100)
          : BOT_GROUP_LIMITS.historyMessages;
      const rawBefore = url.searchParams.get("beforeSequence");
      const parsedBefore = rawBefore !== null && rawBefore !== "" ? Number(rawBefore) : undefined;
      const beforeSequence =
        parsedBefore !== undefined && Number.isInteger(parsedBefore) && parsedBefore > 0
          ? parsedBefore
          : undefined;
      const rows = listBotGroupMessages(id, limit + 1, beforeSequence);
      const hasMore = rows.length > limit;
      const messages = hasMore ? rows.slice(rows.length - limit) : rows;
      return { group, messages, hasMore };
    },
  }),
  route({
    method: "POST",
    path: "/api/agent/bot-groups/:id/messages",
    access: "write",
    status: 201,
    body: true,
    handler: async ({ params, body }) => {
      const id = params.id!;
      groupById(id);
      const message = await sendBotGroupMessage(id, {
        text: asString(body.text),
        content: body.content,
        messageId: asString(body.messageId) || undefined,
        revision: typeof body.revision === "number" ? body.revision : undefined,
      });
      return { message };
    },
  }),
  route({
    method: "POST",
    path: "/api/agent/bot-groups/:id/stop",
    access: "write",
    handler: async ({ req, params }) => {
      const id = params.id!;
      const group = groupById(id);
      const body = await readBody(req).catch(() => ({}) as Record<string, unknown>);
      const turnId = asString(body.turnId) || undefined;
      const stopped = await stopBotGroupTurns(id, turnId);
      return { stopped, group, messages: listBotGroupMessages(id) };
    },
  }),
];
