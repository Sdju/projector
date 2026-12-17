import { BOT_ID } from "@ai-projector/core/modules/agent-bot/index.ts";
import {
  normalizeRoleSnapshot,
  snapshotOfRole,
  type AgentRoleSnapshot,
} from "@ai-projector/core/modules/agent-role/index.ts";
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
import { isAgentBackend, moveProjectChat } from "../../modules/agent/index.ts";
import {
  createBotRoutine,
  deleteBotRoutine,
  deleteBotRoutines,
  deleteBotWork,
  listBotActivity,
  listBotRoutines,
  moveBotItemRecords,
  pauseBotRoutine,
  removeBotFromGroupsWithStop,
  resumeBotRoutine,
  runBotRoutineNow,
  updateBotRoutine,
} from "../../modules/agent-routines/index.ts";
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

async function botAction<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось выполнить действие";
    if (message.toLocaleLowerCase().endsWith("не найдено")) throw new HttpError(404, message);
    if (
      /уже есть ожидающий запуск|не ждёт ответа|уже (?:выполняется|завершено)|Ключ запроса/.test(
        message,
      )
    )
      throw new HttpError(409, message);
    throw error;
  }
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
      if (projectId) await assertProject(projectId);
      let agent: string;
      let snapshot: AgentRoleSnapshot;
      if (roleId) {
        const role = await readAgentRole(roleId, projectId || undefined);
        if (!role || role.kind !== "chat") throw new HttpError(400, "Chat-роль не найдена");
        agent = role.agent;
        snapshot = snapshotOfRole(role);
        delete snapshot.displayName;
      } else {
        agent = asString(body.agent);
        if (!agent) throw new HttpError(400, "Укажите chat-роль или агента бота");
        if (!isAgentBackend(agent)) throw new HttpError(400, `Неизвестный агент: ${String(agent)}`);
        const rawConfig =
          body.config && typeof body.config === "object" && !Array.isArray(body.config)
            ? (body.config as Record<string, unknown>)
            : body;
        const normalized = normalizeRoleSnapshot({
          ...rawConfig,
          roleId: "bot",
          name: asString(body.name) || "Бот",
        });
        if (!normalized) throw new HttpError(400, "Некорректная конфигурация роли бота");
        snapshot = normalized;
      }
      const bot = await createBot(body.name, agent, projectId || undefined, snapshot, {
        allowedProjects: body.allowedProjects,
      });
      json(res, 201, { bot, bots: await listBots() });
    },
  },
  {
    method: "PUT",
    path: "/api/agent/bots/:id",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      const previous = await botById(id);
      const body = await readBody(req);
      if (body.agent !== undefined) {
        const nextAgent = asString(body.agent);
        if (!nextAgent || !isAgentBackend(nextAgent))
          throw new HttpError(400, `Неизвестный агент: ${nextAgent || "пусто"}`);
      }
      if (
        body.projectId !== undefined &&
        body.projectId !== null &&
        typeof body.projectId !== "string"
      )
        throw new HttpError(400, "projectId: id проекта или null для универсального бота");
      const projectId = body.projectId === undefined ? undefined : asString(body.projectId).trim();
      if (projectId) await assertProject(projectId);
      let { role, agent } = body;
      // A project role is trusted only inside its project: a universal bot takes the global role.
      if (projectId === "" && previous.projectId && previous.role.roleId !== previous.id) {
        const catalog = await readAgentRole(previous.role.roleId, undefined);
        if (!catalog || catalog.kind !== "chat")
          throw new HttpError(
            400,
            "Роль проекта нельзя сделать универсальной: нужна глобальная chat-роль с тем же id",
          );
        const snapshot = snapshotOfRole(catalog);
        delete snapshot.displayName;
        role = snapshot;
        agent = catalog.agent;
      }
      const bot = await updateBot(id, {
        name: body.name,
        paused: body.paused,
        agent,
        role,
        projectId,
        allowedProjects: body.allowedProjects,
      });
      const from = previous.projectId ?? "";
      const to = bot.projectId ?? "";
      if (from !== to) {
        moveProjectChat(bot.homeChatId, from, to);
        moveBotItemRecords(bot.id, to);
      }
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
      deleteBotRoutines(id);
      deleteBotWork(id);
      await removeBotFromGroupsWithStop(id);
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
  {
    method: "GET",
    path: "/api/agent/bots/:id/routines",
    handler: async ({ req, res, params }) => {
      pageOnly(req);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { routines: await listBotRoutines(id) });
    },
  },
  {
    method: "POST",
    path: "/api/agent/bots/:id/routines",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      const body = await readBody(req);
      const routine = await botAction(() => createBotRoutine(id, body));
      json(res, 201, { routine, routines: await listBotRoutines(id) });
    },
  },
  {
    method: "PUT",
    path: "/api/agent/bots/:id/routines/:routineId",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      const routineId = decodeURIComponent(params.routineId ?? "");
      const body = await readBody(req);
      const routine = await botAction(() => updateBotRoutine(id, routineId, body));
      json(res, 200, { routine, routines: await listBotRoutines(id) });
    },
  },
  {
    method: "DELETE",
    path: "/api/agent/bots/:id/routines/:routineId",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      const routineId = decodeURIComponent(params.routineId ?? "");
      await botAction(() => deleteBotRoutine(id, routineId));
      json(res, 200, { routines: await listBotRoutines(id) });
    },
  },
  {
    method: "POST",
    path: "/api/agent/bots/:id/routines/:routineId/pause",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      const routineId = decodeURIComponent(params.routineId ?? "");
      const routine = await botAction(() => pauseBotRoutine(id, routineId));
      json(res, 200, { routine, routines: await listBotRoutines(id) });
    },
  },
  {
    method: "POST",
    path: "/api/agent/bots/:id/routines/:routineId/resume",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      const routineId = decodeURIComponent(params.routineId ?? "");
      const routine = await botAction(() => resumeBotRoutine(id, routineId));
      json(res, 200, { routine, routines: await listBotRoutines(id) });
    },
  },
  {
    method: "POST",
    path: "/api/agent/bots/:id/routines/:routineId/run",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      const routineId = decodeURIComponent(params.routineId ?? "");
      const body = await readBody(req);
      const run = await botAction(() =>
        runBotRoutineNow(
          id,
          routineId,
          typeof body.requestId === "string" ? body.requestId : undefined,
        ),
      );
      json(res, 202, { run, routines: await listBotRoutines(id) });
    },
  },
  {
    method: "GET",
    path: "/api/agent/bots/:id/activity",
    handler: async ({ req, res, url, params }) => {
      pageOnly(req);
      const id = decodeURIComponent(params.id ?? "");
      await botById(id);
      const limit = Number(url.searchParams.get("limit")) || 50;
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { activity: await listBotActivity(id, limit) });
    },
  },
];
