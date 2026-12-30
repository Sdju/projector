import { BOT_ID } from "@ai-projector/core/modules/agent-bot/index.ts";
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
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { NotFoundError } from "../../modules/http/index.ts";
import { json, readBody } from "../../modules/transport/index.ts";
import type { RouteDefinition } from "../../modules/transport/index.ts";

const route = createRouteBuilder({ denied: "Боты доступны только со страницы Projector" });

const botRoute = (
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  run: (ctx: {
    id: string;
    params: Record<string, string>;
    body: () => Promise<Record<string, unknown>>;
  }) => Promise<{ status?: number; data: unknown }>,
): RouteDefinition =>
  route({
    method,
    path,
    access: method === "GET" ? "read" : "write",
    handler: async ({ req, res, params }) => {
      const id = params.id!;
      const bot = BOT_ID.test(id) ? await readBot(id) : undefined;
      if (!bot) throw new NotFoundError("Бот не найден");
      const { status = 200, data } = await run({ id, params, body: () => readBody(req) });
      json(res, status, data);
    },
  });

const param = (params: Record<string, string>, key: string) => params[key] ?? "";

/** Obligations, one-shot waits and their inbox view. */
export const routes: RouteDefinition[] = [
  route({
    method: "GET",
    path: "/api/agent/bot-items",
    access: "read",
    handler: async () => ({ items: await listAllBotItemsService() }),
  }),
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
