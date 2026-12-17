import { BOT_ID } from "@ai-projector/core/modules/agent-bot/index.ts";
import { accessAllowed } from "../../modules/access/index.ts";
import { readBot } from "../../modules/agent-bots/index.ts";
import {
  answerBotItemService,
  cancelBotWaitService,
  commentBotItemService,
  createBotItemService,
  createBotWaitService,
  deleteBotItemService,
  listAllBotItemsService,
  listBotItemsService,
  listBotWaitsService,
  readBotItemService,
  updateBotItemService,
} from "../../modules/agent-routines/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { json, readBody } from "../../modules/transport/index.ts";
import type { RouteContext, RouteDefinition } from "../../modules/transport/index.ts";

const pageOnly = (req: RouteContext["req"], change = false) => {
  if (!accessAllowed(req, change))
    throw new HttpError(403, "Боты доступны только со страницы Projector");
};

async function botAction<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось выполнить действие";
    if (message.toLocaleLowerCase().endsWith("не найдено")) throw new HttpError(404, message);
    if (/не ждёт ответа|уже (?:выполняется|завершено)|Ключ запроса/.test(message))
      throw new HttpError(409, message);
    throw error;
  }
}

const botRoute = (
  method: RouteDefinition["method"],
  path: string,
  run: (ctx: {
    id: string;
    params: Record<string, string>;
    body: () => Promise<Record<string, unknown>>;
  }) => Promise<{ status?: number; data: unknown }>,
): RouteDefinition => ({
  method,
  path,
  handler: async ({ req, res, params }) => {
    pageOnly(req, method !== "GET");
    const id = decodeURIComponent(params.id ?? "");
    const bot = BOT_ID.test(id) ? await readBot(id) : undefined;
    if (!bot) throw new HttpError(404, "Бот не найден");
    if (method === "GET") res.setHeader("Cache-Control", "no-store");
    const { status = 200, data } = await botAction(() =>
      run({ id, params, body: () => readBody(req) }),
    );
    json(res, status, data);
  },
});

const param = (params: Record<string, string>, key: string) =>
  decodeURIComponent(params[key] ?? "");

/** Obligations, one-shot waits and their inbox view. */
export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/agent/bot-items",
    handler: async ({ req, res }) => {
      pageOnly(req);
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { items: await listAllBotItemsService() });
    },
  },
  botRoute("GET", "/api/agent/bots/:id/items", async ({ id }) => ({
    data: { items: await listBotItemsService(id) },
  })),
  botRoute("POST", "/api/agent/bots/:id/items", async ({ id, body }) => ({
    status: 201,
    data: {
      item: await createBotItemService(id, await body()),
      items: await listBotItemsService(id),
    },
  })),
  botRoute("GET", "/api/agent/bots/:id/items/:itemId", async ({ id, params }) => ({
    data: { item: await readBotItemService(id, param(params, "itemId")) },
  })),
  botRoute("PUT", "/api/agent/bots/:id/items/:itemId", async ({ id, params, body }) => ({
    data: {
      item: await updateBotItemService(id, param(params, "itemId"), await body()),
      items: await listBotItemsService(id),
    },
  })),
  botRoute("DELETE", "/api/agent/bots/:id/items/:itemId", async ({ id, params }) => {
    const itemId = param(params, "itemId");
    await deleteBotItemService(id, itemId);
    return { data: { item: itemId, deleted: true, items: await listBotItemsService(id) } };
  }),
  botRoute("POST", "/api/agent/bots/:id/items/:itemId/comments", async ({ id, params, body }) => ({
    status: 201,
    data: {
      item: await commentBotItemService(id, param(params, "itemId"), (await body()).text, "user"),
    },
  })),
  botRoute("POST", "/api/agent/bots/:id/items/:itemId/answer", async ({ id, params, body }) => ({
    data: { item: await answerBotItemService(id, param(params, "itemId"), await body()) },
  })),
  botRoute("GET", "/api/agent/bots/:id/waits", async ({ id }) => ({
    data: { waits: await listBotWaitsService(id) },
  })),
  botRoute("POST", "/api/agent/bots/:id/waits", async ({ id, body }) => ({
    status: 201,
    data: {
      wait: await createBotWaitService(id, await body()),
      waits: await listBotWaitsService(id),
    },
  })),
  botRoute("POST", "/api/agent/bots/:id/waits/:waitId/cancel", async ({ id, params }) => ({
    data: {
      wait: await cancelBotWaitService(id, param(params, "waitId")),
      waits: await listBotWaitsService(id),
    },
  })),
];
