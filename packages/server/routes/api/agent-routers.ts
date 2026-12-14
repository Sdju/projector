import {
  createAgentRouter,
  deleteAgentRouter,
  readAgentRouter,
  readForcedQuotaScopes,
  resolveAgentRoute,
  routerSettings,
  saveAgentRouter,
  saveForcedQuotaScopes,
} from "../../modules/agent-routers/index.ts";
import { normalizeAgentRouter } from "@ai-projector/core/modules/agent-router/index.ts";
import { accessAllowed } from "../../modules/access/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { asString, json, readBody } from "../../modules/transport/index.ts";
import type { RouteDefinition } from "../../modules/transport/index.ts";
import type { MessagePart } from "../../modules/agent/index.ts";

const pageOnly = (req: Parameters<typeof accessAllowed>[0], change = false) => {
  if (!accessAllowed(req, change))
    throw new HttpError(403, "Роутеры доступны только со страницы Projector");
};

function routerBody(body: Record<string, unknown>): Record<string, unknown> {
  const router = body.router;
  if (!router || typeof router !== "object" || Array.isArray(router))
    throw new HttpError(400, "Укажите router");
  return router as Record<string, unknown>;
}

function previewParts(body: Record<string, unknown>): MessagePart[] | undefined {
  const parts: MessagePart[] = [];
  if (body.hasImages === true) {
    parts.push({ type: "image", id: "preview-img", name: "preview.png", mime: "image/png" });
  }
  const fileCount =
    typeof body.fileCount === "number" && Number.isFinite(body.fileCount)
      ? Math.max(0, Math.min(20, Math.floor(body.fileCount)))
      : 0;
  for (let index = 0; index < fileCount; index++) {
    parts.push({ type: "file", path: `file-${index + 1}.ts` });
  }
  return parts.length ? parts : undefined;
}

/** Standalone reusable Agent Routers (models + execution agents). */
export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/agent/routers",
    handler: async ({ req, res }) => {
      pageOnly(req);
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, await routerSettings());
    },
  },
  {
    method: "POST",
    path: "/api/agent/routers",
    handler: async ({ req, res }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      try {
        json(res, 201, await createAgentRouter(routerBody(await readBody(req))));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, error instanceof Error ? error.message : "Неверный роутер");
      }
    },
  },
  {
    method: "POST",
    path: "/api/agent/routers/preview",
    handler: async ({ req, res }) => {
      pageOnly(req);
      res.setHeader("Cache-Control", "no-store");
      const body = await readBody(req);
      const raw = body.router;
      const draft =
        raw && typeof raw === "object" && !Array.isArray(raw)
          ? normalizeAgentRouter({
              ...(raw as object),
              id: asString((raw as Record<string, unknown>).id) || "router-preview",
            })
          : undefined;
      if (!draft) throw new HttpError(400, "Некорректный черновик роутера");
      const result = await resolveAgentRoute(
        draft,
        {
          message: asString(body.message),
          parts: previewParts(body),
          roleId: asString(body.roleId) || undefined,
          projectId: asString(body.projectId) || undefined,
        },
        { rememberChoice: false },
      );
      json(res, 200, { decision: result.decision });
    },
  },
  {
    method: "POST",
    path: "/api/agent/routers/:id/preview",
    handler: async ({ req, res, params }) => {
      pageOnly(req);
      res.setHeader("Cache-Control", "no-store");
      const id = decodeURIComponent(params.id ?? "");
      const router = await readAgentRouter(id);
      if (!router) throw new HttpError(404, `Неизвестный роутер: ${id}`);
      const body = await readBody(req);
      const result = await resolveAgentRoute(
        router,
        {
          message: asString(body.message),
          parts: previewParts(body),
          roleId: asString(body.roleId) || undefined,
          projectId: asString(body.projectId) || undefined,
        },
        { rememberChoice: false },
      );
      json(res, 200, { decision: result.decision });
    },
  },
  {
    method: "PUT",
    path: "/api/agent/routers/:id",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const id = decodeURIComponent(params.id ?? "");
      const body = await readBody(req);
      try {
        json(res, 200, await saveAgentRouter(id, routerBody(body)));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        const message = error instanceof Error ? error.message : "Неверный роутер";
        throw new HttpError(message.startsWith("Неизвестный") ? 404 : 400, message);
      }
    },
  },
  {
    method: "DELETE",
    path: "/api/agent/routers/:id",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const id = decodeURIComponent(params.id ?? "");
      try {
        json(res, 200, await deleteAgentRouter(id));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        const message = error instanceof Error ? error.message : "Не удалось удалить роутер";
        throw new HttpError(message.startsWith("Неизвестный") ? 404 : 400, message);
      }
    },
  },
  {
    method: "GET",
    path: "/api/agent/quota-force",
    handler: async ({ req, res }) => {
      pageOnly(req);
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { forced: await readForcedQuotaScopes() });
    },
  },
  {
    method: "PUT",
    path: "/api/agent/quota-force",
    handler: async ({ req, res }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const body = await readBody(req);
      json(res, 200, { forced: await saveForcedQuotaScopes(body.forced) });
    },
  },
];
