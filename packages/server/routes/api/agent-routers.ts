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
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { HttpError, NotFoundError } from "../../modules/http/index.ts";
import { asString, json } from "../../modules/transport/index.ts";
import type { RouteDefinition } from "../../modules/transport/index.ts";
import type { MessagePart } from "../../modules/agent/index.ts";

const route = createRouteBuilder({ denied: "Роутеры доступны только со страницы Projector" });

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

function previewRequest(body: Record<string, unknown>) {
  return {
    message: asString(body.message),
    parts: previewParts(body),
    roleId: asString(body.roleId) || undefined,
    projectId: asString(body.projectId) || undefined,
  };
}

/** Standalone reusable Agent Routers (models + execution agents). */
export const routes: RouteDefinition[] = [
  route({
    method: "GET",
    path: "/api/agent/routers",
    access: "read",
    handler: () => routerSettings(),
  }),
  route({
    method: "POST",
    path: "/api/agent/routers",
    access: "write",
    body: true,
    handler: async ({ res, body }) => {
      json(res, 201, await createAgentRouter(routerBody(body)));
    },
  }),
  route({
    method: "POST",
    path: "/api/agent/routers/preview",
    access: "read",
    body: true,
    handler: async ({ body }) => {
      const raw = body.router;
      const draft =
        raw && typeof raw === "object" && !Array.isArray(raw)
          ? normalizeAgentRouter({
              ...(raw as object),
              id: asString((raw as Record<string, unknown>).id) || "router-preview",
            })
          : undefined;
      if (!draft) throw new HttpError(400, "Некорректный черновик роутера");
      const result = await resolveAgentRoute(draft, previewRequest(body), {
        rememberChoice: false,
      });
      return { decision: result.decision };
    },
  }),
  route({
    method: "POST",
    path: "/api/agent/routers/:id/preview",
    access: "read",
    body: true,
    handler: async ({ params, body }) => {
      const router = await readAgentRouter(params.id!);
      if (!router) throw new NotFoundError(`Неизвестный роутер: ${params.id}`);
      const result = await resolveAgentRoute(router, previewRequest(body), {
        rememberChoice: false,
      });
      return { decision: result.decision };
    },
  }),
  route({
    method: "PUT",
    path: "/api/agent/routers/:id",
    access: "write",
    body: true,
    handler: ({ params, body }) => saveAgentRouter(params.id!, routerBody(body)),
  }),
  route({
    method: "DELETE",
    path: "/api/agent/routers/:id",
    access: "write",
    handler: ({ params }) => deleteAgentRouter(params.id!),
  }),
  route({
    method: "GET",
    path: "/api/agent/quota-force",
    access: "read",
    handler: async () => ({ forced: await readForcedQuotaScopes() }),
  }),
  route({
    method: "PUT",
    path: "/api/agent/quota-force",
    access: "write",
    body: true,
    handler: async ({ body }) => ({ forced: await saveForcedQuotaScopes(body.forced) }),
  }),
];
