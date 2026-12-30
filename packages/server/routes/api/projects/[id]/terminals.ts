import { defineRoute } from "../../../../modules/api-route/index.ts";
import {
  json,
  readBody,
  type RouteContext,
  type RouteDefinition,
} from "../../../../modules/transport/index.ts";
import { uploadTerminalFile } from "../../../../modules/terminal/index.ts";
import { terminalControl } from "../../../../modules/terminal-control/index.ts";

/** HTTP compatibility and binary upload; the browser controls sessions over WS. */
async function control({ req, res, url, method, params }: RouteContext, sessionId?: string) {
  const body = method === "GET" ? {} : await readBody(req);
  const result = await terminalControl(
    params.id,
    method,
    sessionId,
    body,
    url.searchParams.get("link") ?? undefined,
  );
  json(
    res,
    result.error ? 409 : method === "POST" && (!sessionId || body.action === "restart") ? 201 : 200,
    result,
  );
}

export const routes: RouteDefinition[] = [
  defineRoute({
    method: "PUT",
    path: "/api/projects/:id/terminals/:sessionId",
    access: "write",
    denied: "Загрузка доступна только со страницы Projector",
    project: "param",
    handler: async ({ req, res, url, params, project }) => {
      json(res, 201, {
        path: await uploadTerminalFile(
          project.id,
          params.sessionId!,
          req,
          url.searchParams.get("name") ?? "",
        ),
      });
    },
  }),
  {
    method: ["GET", "POST", "DELETE"],
    path: "/api/projects/:id/terminals",
    handler: (context) => control(context),
  },
  {
    method: ["GET", "POST", "DELETE"],
    path: "/api/projects/:id/terminals/:sessionId",
    handler: (context) => control(context, context.params.sessionId),
  },
];
