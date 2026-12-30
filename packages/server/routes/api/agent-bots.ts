import { BOT_ID } from "@ai-projector/core/modules/agent-bot/index.ts";
import {
  normalizeRoleSnapshot,
  snapshotOfRole,
  type AgentRoleSnapshot,
} from "@ai-projector/core/modules/agent-role/index.ts";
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
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { HttpError, NotFoundError } from "../../modules/http/index.ts";
import { loadProjects } from "../../modules/projects/index.ts";
import { asString, json, readBody } from "../../modules/transport/index.ts";
import type { RouteDefinition } from "../../modules/transport/index.ts";

const route = createRouteBuilder({ denied: "Боты доступны только со страницы Projector" });

async function assertProject(id: string): Promise<void> {
  if (!(await loadProjects()).some((project) => project.id === id))
    throw new HttpError(400, "Проект бота не найден");
}

async function botById(id: string) {
  const bot = BOT_ID.test(id) ? await readBot(id) : undefined;
  if (!bot) throw new NotFoundError("Бот не найден");
  return bot;
}

export const routes: RouteDefinition[] = [
  route({
    method: "GET",
    path: "/api/agent/bots",
    access: "read",
    handler: async () => ({ bots: await listBots() }),
  }),
  route({
    method: "POST",
    path: "/api/agent/bots",
    access: "write",
    body: true,
    handler: async ({ res, body }) => {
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
  }),
  route({
    method: "PUT",
    path: "/api/agent/bots/:id",
    access: "write",
    handler: async ({ req, params }) => {
      const id = params.id!;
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
      return { bot, bots: await listBots() };
    },
  }),
  route({
    method: "DELETE",
    path: "/api/agent/bots/:id",
    access: "write",
    handler: async ({ params }) => {
      const id = params.id!;
      await botById(id);
      deleteBotRoutines(id);
      deleteBotWork(id);
      await removeBotFromGroupsWithStop(id);
      await deleteBot(id);
      return { bots: await listBots() };
    },
  }),
  route({
    method: "GET",
    path: "/api/agent/bots/:id/memory",
    access: "read",
    handler: async ({ params }) => {
      await botById(params.id!);
      return { text: await readBotMemory(params.id!) };
    },
  }),
  route({
    method: "PUT",
    path: "/api/agent/bots/:id/memory",
    access: "write",
    handler: async ({ req, params }) => {
      await botById(params.id!);
      const body = await readBody(req);
      return { text: await writeBotMemory(params.id!, body.text) };
    },
  }),
  route({
    method: "DELETE",
    path: "/api/agent/bots/:id/memory",
    access: "write",
    handler: async ({ req, params }) => {
      await botById(params.id!);
      const body = await readBody(req);
      return { text: await forgetBotMemory(params.id!, body.fact) };
    },
  }),
  route({
    method: "GET",
    path: "/api/agent/bots/:id/routines",
    access: "read",
    handler: async ({ params }) => {
      await botById(params.id!);
      return { routines: await listBotRoutines(params.id!) };
    },
  }),
  route({
    method: "POST",
    path: "/api/agent/bots/:id/routines",
    access: "write",
    handler: async ({ req, res, params }) => {
      const id = params.id!;
      await botById(id);
      const routine = await createBotRoutine(id, await readBody(req));
      json(res, 201, { routine, routines: await listBotRoutines(id) });
    },
  }),
  route({
    method: "PUT",
    path: "/api/agent/bots/:id/routines/:routineId",
    access: "write",
    handler: async ({ req, params }) => {
      const id = params.id!;
      await botById(id);
      const routine = await updateBotRoutine(id, params.routineId!, await readBody(req));
      return { routine, routines: await listBotRoutines(id) };
    },
  }),
  route({
    method: "DELETE",
    path: "/api/agent/bots/:id/routines/:routineId",
    access: "write",
    handler: async ({ params }) => {
      const id = params.id!;
      await botById(id);
      await deleteBotRoutine(id, params.routineId!);
      return { routines: await listBotRoutines(id) };
    },
  }),
  ...(
    [
      ["pause", pauseBotRoutine],
      ["resume", resumeBotRoutine],
    ] as const
  ).map(([action, change]) =>
    route({
      method: "POST",
      path: `/api/agent/bots/:id/routines/:routineId/${action}`,
      access: "write",
      handler: async ({ params }) => {
        const id = params.id!;
        await botById(id);
        const routine = await change(id, params.routineId!);
        return { routine, routines: await listBotRoutines(id) };
      },
    }),
  ),
  route({
    method: "POST",
    path: "/api/agent/bots/:id/routines/:routineId/run",
    access: "write",
    handler: async ({ req, res, params }) => {
      const id = params.id!;
      await botById(id);
      const body = await readBody(req);
      const run = await runBotRoutineNow(
        id,
        params.routineId!,
        typeof body.requestId === "string" ? body.requestId : undefined,
      );
      json(res, 202, { run, routines: await listBotRoutines(id) });
    },
  }),
  route({
    method: "GET",
    path: "/api/agent/bots/:id/activity",
    access: "read",
    handler: async ({ url, params }) => {
      await botById(params.id!);
      const limit = Number(url.searchParams.get("limit")) || 50;
      return { activity: await listBotActivity(params.id!, limit) };
    },
  }),
];
