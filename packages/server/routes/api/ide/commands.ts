import { createRouteBuilder } from "../../../modules/api-route/index.ts";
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
import { asString, json, readBody } from "../../../modules/transport/index.ts";

const route = createRouteBuilder({ denied: "Доступ запрещён" });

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
export const routes = [
  route({
    method: "POST",
    path: "/api/ide/command-request",
    access: "read",
    handler: async ({ req, res }) => {
      const header = req.headers.authorization;
      const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;
      if (!(await ideMcpTokenMatches(token))) throw new HttpError(403, "Неверный ключ MCP");
      const input = await readBody(req);
      const projectId = asString(input.projectId);
      const request = commandCall(input.request);
      const runId = asString(input.runId);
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
      const session = asString(input.session) || projectId;
      const approved =
        runId && request.operation === "execute"
          ? await approveAgentMcpCommand(runId, projectId, request)
          : false;
      return {
        output: await requestIdeCommand(projectId, session, request, 60_000, { approved }),
      };
    },
  }),
  route({
    method: "POST",
    path: "/api/ide/command-request/claim",
    access: "write",
    denied: "Доступно только странице Projector",
    body: true,
    handler: ({ body }) => ({ claimed: claimIdeCommand(asString(body.id), asString(body.page)) }),
  }),
  route({
    method: "POST",
    path: "/api/ide/command-request/result",
    access: "write",
    denied: "Доступно только странице Projector",
    body: true,
    handler: ({ res, body }) => {
      const accepted = completeIdeCommand(asString(body.id), asString(body.page), {
        output: body.output,
        error: asString(body.error) || undefined,
      });
      json(res, accepted ? 200 : 410, { accepted });
    },
  }),
];
