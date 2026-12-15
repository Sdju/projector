import { BOT_ID } from "@ai-projector/core/modules/agent-bot/index.ts";
import { snapshotOfRole } from "@ai-projector/core/modules/agent-role/index.ts";
import { accessAllowed } from "../../modules/access/index.ts";
import {
  createBot,
  deleteBot,
  forgetBotMemory,
  listBots,
  readBot,
  readBotMemory,
  updateBot,
  writeBotMemory,
} from "../../modules/agent-bots/index.ts";
import { readAgentRole } from "../../modules/agent-roles/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { loadProjects } from "../../modules/projects/index.ts";
import { asString, json, readBody } from "../../modules/transport/index.ts";
import type { RouteDefinition } from "../../modules/transport/index.ts";

const pageOnly = (req: Parameters<typeof accessAllowed>[0], change = false) => {
  if (!accessAllowed(req, change))
    throw new HttpError(403, "Боты доступны только со страницы Projector");
};

async function assertProject(id: string): Promise<void> {
  if (!(await loadProjects()).some((project) => project.id === id))
    throw new HttpError(400, "Проект бота не найден");
}

async function botById(id: string) {
  const bot = BOT_ID.test(id) ? await readBot(id) : undefined;
  if (!bot) throw new HttpError(404, "Бот не найден");
  return bot;
}

export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/agent/bots",
    handler: async ({ req, res }) => {
      pageOnly(req);
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { bots: await listBots() });
    },
  },
  {
    method: "POST",
    path: "/api/agent/bots",
    handler: async ({ req, res }) => {
      pageOnly(req, true);
      const body = await readBody(req);
      const projectId = asString(body.projectId);
      const roleId = asString(body.role);
      await assertProject(projectId);
      const role = await readAgentRole(roleId, projectId);
      if (!role || role.kind !== "chat") throw new HttpError(400, "Chat-роль не найдена");
      const bot = await createBot(body.name, role.agent, projectId, snapshotOfRole(role));
      json(res, 201, { bot, bots: await listBots() });
    },
  },
  {
    method: "PUT",
    path: "/api/agent/bots/:id",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      const body = await readBody(req);
      const bot = await updateBot(id, { name: body.name });
      json(res, 200, { bot, bots: await listBots() });
    },
  },
  {
    method: "DELETE",
    path: "/api/agent/bots/:id",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      await deleteBot(id);
      json(res, 200, { bots: await listBots() });
    },
  },
  {
    method: "GET",
    path: "/api/agent/bots/:id/memory",
    handler: async ({ req, res, params }) => {
      pageOnly(req);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { text: await readBotMemory(id) });
    },
  },
  {
    method: "PUT",
    path: "/api/agent/bots/:id/memory",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      const body = await readBody(req);
      json(res, 200, { text: await writeBotMemory(id, body.text) });
    },
  },
  {
    method: "DELETE",
    path: "/api/agent/bots/:id/memory",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      const body = await readBody(req);
      json(res, 200, { text: await forgetBotMemory(id, body.fact) });
    },
  },
];
