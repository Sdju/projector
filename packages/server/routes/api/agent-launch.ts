import {
  acpLaunchSettings,
  resetAcpLaunchOverride,
  setAcpLaunchOverride,
  warmAcpLaunchEnv,
} from "../../modules/agents/acp/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { createRouteBuilder } from "../../modules/api-route/index.ts";

const route = createRouteBuilder({
  access: "read",
  denied: "Настройки запуска доступны только со страницы Projector",
});

function agentId(params: Record<string, string | undefined>): string {
  const id = params.id?.trim() ?? "";
  if (!id) throw new HttpError(400, "Укажите агента");
  return id;
}

/** Machine-local ACP launch overrides: what command each registered ACP backend starts. */
export const routes = [
  route({
    method: "GET",
    path: "/api/agent/launch",
    handler: async () => acpLaunchSettings(await warmAcpLaunchEnv()),
  }),
  route({
    method: "PUT",
    path: "/api/agent/launch/:id",
    access: "write",
    body: true,
    bodyLimit: 1024 * 1024,
    handler: ({ params, body }) => setAcpLaunchOverride(agentId(params), body),
  }),
  route({
    method: "DELETE",
    path: "/api/agent/launch/:id",
    access: "write",
    handler: ({ params }) => resetAcpLaunchOverride(agentId(params)),
  }),
];
