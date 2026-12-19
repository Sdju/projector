import { accessAllowed } from "../../../modules/access/index.ts";
import { HttpError } from "../../../modules/http/index.ts";
import {
  claimIdeCommand,
  completeIdeCommand,
  ideMcpTokenMatches,
  requestIdeCommand,
} from "../../../modules/ide/index.ts";
import type { AgentCommandCall } from "@ai-projector/core/modules/ide/index.ts";
import {
  approveAgentMcpCommand,
  runCommandOverlay,
  withCommandOverlay,
} from "../../../modules/agent/index.ts";
import {
  asString,
  json,
  readBody,
  type RouteDefinition,
} from "../../../modules/transport/index.ts";

function commandCall(value: unknown): AgentCommandCall {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(400, "Некорректный запрос команды");
  const body = value as Record<string, unknown>;
  const operation = asString(body.operation);
  if (!["list", "describe", "execute"].includes(operation))
    throw new HttpError(400, "operation: list, describe или execute");
  return {
    operation: operation as AgentCommandCall["operation"],
    ...(typeof body.query === "string" ? { query: body.query.slice(0, 400) } : {}),
    ...(typeof body.command === "string" ? { command: body.command.slice(0, 200) } : {}),
    ...(typeof body.scope === "string" ? { scope: body.scope.slice(0, 200) } : {}),
    ...(body.args === undefined ? {} : { args: body.args }),
  };
}

/**
 * The bridge of the built-in IDE MCP server: an external agent's tool call arrives here with the
 * server's key, the open page claims it and returns the result of the live command registry.
 */
export const routes: RouteDefinition[] = [
  {
    method: "POST",
    path: "/api/ide/command-request",
    handler: async ({ req, res }) => {
      res.setHeader("Cache-Control", "no-store");
      if (!accessAllowed(req, false)) throw new HttpError(403, "Доступ запрещён");
      const header = req.headers.authorization;
      const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;
      if (!(await ideMcpTokenMatches(token))) throw new HttpError(403, "Неверный ключ MCP");
      const body = await readBody(req);
      const projectId = asString(body.projectId);
      const request = commandCall(body.request);
      const runId = asString(body.runId);
      const overlay = runId ? runCommandOverlay(runId) : undefined;
      if (overlay && (overlay.projectId ?? "") !== projectId)
        throw new HttpError(403, "Ход агента относится к другому проекту");
      if (overlay) {
        if (request.operation === "execute")
          await approveAgentMcpCommand(runId, projectId, request);
        json(res, 200, { output: await withCommandOverlay(overlay)(request) });
        return;
      }
      if (!projectId) throw new HttpError(400, "Укажите projectId");
      const session = asString(body.session) || projectId;
      const approved =
        runId && request.operation === "execute"
          ? await approveAgentMcpCommand(runId, projectId, request)
          : false;
      json(res, 200, {
        output: await requestIdeCommand(projectId, session, request, 60_000, { approved }),
      });
    },
  },
  {
    method: "POST",
    path: "/api/ide/command-request/claim",
    handler: async ({ req, res }) => {
      res.setHeader("Cache-Control", "no-store");
      if (!accessAllowed(req, true)) throw new HttpError(403, "Доступно только странице Projector");
      const body = await readBody(req);
      json(res, 200, { claimed: claimIdeCommand(asString(body.id), asString(body.page)) });
    },
  },
  {
    method: "POST",
    path: "/api/ide/command-request/result",
    handler: async ({ req, res }) => {
      res.setHeader("Cache-Control", "no-store");
      if (!accessAllowed(req, true)) throw new HttpError(403, "Доступно только странице Projector");
      const body = await readBody(req);
      const accepted = completeIdeCommand(asString(body.id), asString(body.page), {
        output: body.output,
        error: asString(body.error) || undefined,
      });
      json(res, accepted ? 200 : 410, { accepted });
    },
  },
];
