import {
  BOT_GROUP_ID,
  BOT_GROUP_LIMITS,
  BOT_ID,
  botAllowsProject,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { accessAllowed } from "../../modules/access/index.ts";
import { listBots } from "../../modules/agent-bots/index.ts";
import {
  BotGroupError,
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
import { asString, json, readBody } from "../../modules/transport/index.ts";
import type { RouteDefinition } from "../../modules/transport/index.ts";

const pageOnly = (req: Parameters<typeof accessAllowed>[0], change = false) => {
  if (!accessAllowed(req, change))
    throw new HttpError(403, "Общие чаты ботов доступны только со страницы Projector");
};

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

async function groupAction<T>(task: () => Promise<T> | T): Promise<T> {
  try {
    return await task();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof BotGroupError) throw new HttpError(error.status, error.message);
    const message = error instanceof Error ? error.message : "Не удалось выполнить действие";
    throw new HttpError(400, message);
  }
}

export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/agent/bot-groups",
    handler: async ({ req, res }) => {
      pageOnly(req);
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { groups: listBotGroupRecords() });
    },
  },
  {
    method: "POST",
    path: "/api/agent/bot-groups",
    handler: async ({ req, res }) => {
      pageOnly(req, true);
      const body = await readBody(req);
      const projectId = asString(body.projectId);
      if (projectId) await assertProject(projectId);
      const memberBotIds = await validateMemberBotIds(body.memberBotIds, projectId || undefined);
      validateReplyMode(body.replyMode, memberBotIds);
      const group = await groupAction(() =>
        createBotGroupRecord({
          name: body.name,
          ...(projectId ? { projectId } : {}),
          memberBotIds,
          replyMode: body.replyMode,
        }),
      );
      json(res, 201, { group, groups: listBotGroupRecords() });
    },
  },
  {
    method: "GET",
    path: "/api/agent/bot-groups/:id",
    handler: async ({ req, res, params }) => {
      pageOnly(req);
      const id = decodeURIComponent(params.id ?? "");
      const group = groupById(id);
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { group });
    },
  },
  {
    method: "PUT",
    path: "/api/agent/bot-groups/:id",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      const existing = groupById(id);
      const body = await readBody(req);
      const memberBotIds =
        body.memberBotIds !== undefined
          ? await validateMemberBotIds(body.memberBotIds, existing.projectId)
          : undefined;
      validateReplyMode(
        body.replyMode,
        memberBotIds ?? existing.members.map((member) => member.botId),
      );
      const group = await groupAction(() =>
        updateBotGroupWithStop(id, {
          name: body.name,
          memberBotIds,
          replyMode: body.replyMode,
        }),
      );
      json(res, 200, { group, groups: listBotGroupRecords() });
    },
  },
  {
    method: "DELETE",
    path: "/api/agent/bot-groups/:id",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      groupById(id);
      await deleteBotGroupWithStop(id);
      json(res, 200, { groups: listBotGroupRecords() });
    },
  },
  {
    method: "GET",
    path: "/api/agent/bot-groups/:id/messages",
    handler: async ({ req, res, params, url }) => {
      pageOnly(req);
      const id = decodeURIComponent(params.id ?? "");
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
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { group, messages, hasMore });
    },
  },
  {
    method: "POST",
    path: "/api/agent/bot-groups/:id/messages",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      groupById(id);
      const body = await readBody(req);
      const message = await groupAction(() =>
        sendBotGroupMessage(id, {
          text: asString(body.text),
          content: body.content,
          messageId: asString(body.messageId) || undefined,
          revision: typeof body.revision === "number" ? body.revision : undefined,
        }),
      );
      json(res, 201, { message });
    },
  },
  {
    method: "POST",
    path: "/api/agent/bot-groups/:id/stop",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      const group = groupById(id);
      const body = await readBody(req).catch(() => ({}) as Record<string, unknown>);
      const turnId = asString(body.turnId) || undefined;
      const stopped = await stopBotGroupTurns(id, turnId);
      json(res, 200, { stopped, group, messages: listBotGroupMessages(id) });
    },
  },
];
