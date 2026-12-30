import { mkdir, stat } from "node:fs/promises";
import {
  getSnapshot,
  listProjectSnapshots,
  startProject,
  stopProject,
} from "../../../../modules/processes/index.ts";
import {
  loadProjects,
  expandPath,
  sameLocalPath,
  updateProjects,
  resolveProjectIcon,
} from "../../../../modules/projects/index.ts";
import { projectAppUrl } from "@ai-projector/core/modules/app-paths/index.ts";
import { defineRoute, type ApiRouteSpec } from "../../../../modules/api-route/index.ts";
import { HttpError } from "../../../../modules/http/index.ts";
import { isLocalRequest } from "../../../../modules/access/index.ts";
import { auditProjectTrust } from "../../../../modules/project-trust/index.ts";
import { clearProjectPluginCode } from "../../../../modules/project-plugins/index.ts";
import {
  devcontainerState,
  decideDevcontainer,
  stopDevcontainer,
} from "../../../../modules/devcontainer/index.ts";
import { openBrowser, openWindow } from "../../../../modules/window/index.ts";
import { closeProjectTerminals } from "../../../../modules/terminal/index.ts";
import { projectHostedRepository } from "../../../../modules/workspace/index.ts";
import { gitHostAdapters } from "../../../../modules/git-hosts/index.ts";
import {
  json,
  readBody,
  asString,
  type RouteDefinition,
} from "../../../../modules/transport/index.ts";
import {
  parseMode,
  normalizeProject,
  withRuntime,
  sendIconFile,
  sendLetterIcon,
  launchHtml,
} from "../../../../modules/project-presentation/index.ts";

/** The global HTTP gate already admits these requests; every route works on the `:id` project. */
const route = (spec: Omit<ApiRouteSpec<undefined, "param">, "access" | "project">) =>
  defineRoute({ ...spec, access: "public", project: "param" });

export const routes: RouteDefinition[] = [
  route({
    method: "GET",
    path: "/api/projects/:id",
    handler: ({ project }) => ({ project: withRuntime(project) }),
  }),
  route({
    method: "PATCH",
    path: "/api/projects/:id",
    handler: async (context) => {
      const { project, req, res } = context;
      const body = await readBody(req);
      const next = normalizeProject({ ...project, ...body }, project);
      await updateProjects((current) => {
        const currentIndex = current.findIndex((item) => item.id === project.id);
        if (currentIndex === -1) throw new HttpError(404, "Проект не найден");
        current[currentIndex] = next;
      });
      json(res, 200, { project: withRuntime(next) });
    },
  }),
  route({
    method: "DELETE",
    path: "/api/projects/:id",
    handler: async (context) => {
      const { project } = context;
      stopProject(project.id);
      closeProjectTerminals(project.id);
      await clearProjectPluginCode(project.id);
      await updateProjects((current) => {
        const currentIndex = current.findIndex((item) => item.id === project.id);
        if (currentIndex !== -1) current.splice(currentIndex, 1);
      });
      json(context.res, 200, { ok: true });
    },
  }),
  route({
    // Recovery of a project whose folder is gone: recreate it or point the project elsewhere.
    method: "POST",
    path: "/api/projects/:id/directory",
    handler: async (context) => {
      const { project, req, res } = context;
      const body = await readBody(req);
      const isDirectory = (dir: string) =>
        stat(dir).then(
          (info) => info.isDirectory(),
          () => false,
        );
      const mode = asString(body.mode);
      if (mode !== "create" && mode !== "relocate")
        throw new HttpError(400, "mode: create или relocate");
      const target = expandPath(mode === "create" ? project.path : asString(body.path));
      if (mode === "relocate" && !asString(body.path).trim())
        throw new HttpError(400, "Укажите новый путь");
      if (mode === "relocate" && !(await isDirectory(target))) {
        if (body.create !== true) throw new HttpError(400, "Папка не найдена");
      }
      if (!(await isDirectory(target))) {
        const existing = await stat(target).catch(() => null);
        if (existing) throw new HttpError(400, "Путь занят файлом");
        await mkdir(target, { recursive: true });
      }
      if (mode === "relocate" && !sameLocalPath(project.path, target)) {
        const duplicate = (await loadProjects()).find(
          (item) => item.id !== project.id && sameLocalPath(item.path, target),
        );
        if (duplicate) throw new HttpError(409, `Путь уже занят проектом «${duplicate.name}»`);
        stopProject(project.id);
        closeProjectTerminals(project.id);
        await clearProjectPluginCode(project.id);
        await updateProjects((current) => {
          const item = current.find((entry) => entry.id === project.id);
          if (!item) throw new HttpError(404, "Проект не найден");
          item.path = target;
        });
      }
      json(res, 200, { project: withRuntime({ ...project, path: target }) });
    },
  }),
  route({
    method: "POST",
    path: "/api/projects/:id/start",
    handler: async (context) => {
      const { project } = context;
      const body = await readBody(context.req);
      const commandId = asString(body.commandId) || undefined;
      if (commandId && !project.commands.some((command) => command.id === commandId))
        throw new HttpError(404, "Сценарий запуска не найден");
      const runtime = startProject(project, commandId, parseMode(body.mode));
      json(context.res, 200, {
        runtime,
        processes: listProjectSnapshots(project.id),
      });
    },
  }),
  route({
    method: "POST",
    path: "/api/projects/:id/stop",
    handler: async (context) => {
      const { project } = context;
      const body = await readBody(context.req);
      const commandId = asString(body.commandId) || undefined;
      if (Object.hasOwn(body, "commandId") && !commandId)
        throw new HttpError(400, "Укажите непустой строковый commandId");
      json(context.res, 200, {
        runtime: stopProject(project.id, commandId),
        processes: listProjectSnapshots(project.id),
      });
    },
  }),
  route({
    method: "POST",
    path: "/api/projects/:id/open",
    handler: async (context) => {
      const { project } = context;
      const body = await readBody(context.req);
      const commandId = asString(body.commandId) || undefined;
      const runtime = getSnapshot(project.id, commandId);
      const target = runtime.url || project.url;
      if (!target) throw new Error("Нет адреса для открытия");
      if (parseMode(body.mode) === "window") openWindow(projectAppUrl(project.id, commandId));
      else openBrowser(target);
      json(context.res, 200, { ok: true, url: target });
    },
  }),
  ...gitHostAdapters().map((host) =>
    route({
      method: "GET",
      path: `/api/projects/:id/${host.id}`,
      handler: async ({ project, res }) => {
        json(res, 200, {
          repository: project.environment
            ? null
            : await projectHostedRepository(project.path, host.id),
        });
      },
    }),
  ),
  route({
    method: "GET",
    path: "/api/projects/:id/devcontainer",
    handler: async (context) => {
      json(context.res, 200, devcontainerState(context.project));
    },
  }),
  route({
    method: "POST",
    path: "/api/projects/:id/devcontainer",
    handler: async (context) => {
      const { project } = context;
      // Trust is granted at the keyboard of this machine: never over LAN, never by the agent.
      if (!isLocalRequest(context.req))
        throw new HttpError(403, "Доверие к репозиторию задаётся только на локальной машине");
      const body = await readBody(context.req);
      if (body.decision !== "trusted" && body.decision !== "declined" && body.decision !== "forget")
        throw new HttpError(400, "decision: trusted, declined или forget");
      const state = await decideDevcontainer(project, body.decision, body.hash);
      void auditProjectTrust(project.id);
      json(context.res, 200, state);
    },
  }),
  route({
    method: "POST",
    path: "/api/projects/:id/devcontainer-stop",
    handler: async (context) => {
      const { project } = context;
      json(context.res, 200, await stopDevcontainer(project));
    },
  }),
  route({
    method: "GET",
    path: "/api/projects/:id/icon",
    handler: async (context) => {
      const { project } = context;
      const file = await resolveProjectIcon(project.path, project.icon);
      if (file) sendIconFile(context.res, file);
      else sendLetterIcon(context.res, project.name);
    },
  }),
  route({
    method: "GET",
    path: "/api/projects/:id/app",
    handler: async (context) => {
      const { project } = context;
      const commandId = asString(context.url.searchParams.get("commandId")) || undefined;
      const runtime = getSnapshot(project.id, commandId);
      const target = runtime.url || project.url;
      if (!target) throw new Error("Нет адреса для открытия");
      context.res.statusCode = 200;
      context.res.setHeader("Content-Type", "text/html; charset=utf-8");
      context.res.setHeader("Cache-Control", "no-store");
      context.res.end(launchHtml(project, target));
    },
  }),
];
