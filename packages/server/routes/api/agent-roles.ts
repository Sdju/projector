import {
  createChatRole,
  deleteChatRole,
  readAgentRole,
  readProjectAgentRole,
  readRoleAvatar,
  reorderChatRoles,
  resetServiceRole,
  roleIdsOf,
  roleSettings,
  saveChatRole,
  saveRoleAvatar,
  saveServiceRole,
} from "../../modules/agent-roles/index.ts";
import { isAgentBackend } from "../../modules/agent/index.ts";
import { syncBotsForRole } from "../../modules/agent-bots/index.ts";
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { asString } from "../../modules/transport/index.ts";
import { isServiceRoleId, roleDisplayName } from "@ai-projector/core/modules/agent-role/index.ts";

const route = createRouteBuilder({
  access: "read",
  denied: "Роли доступны только со страницы Projector",
});

/** A chat role from the request body; the id is part of the address, never of the payload. */
function chatRoleFrom(body: Record<string, unknown>, savedAgent?: string): Record<string, unknown> {
  const role = body.role;
  if (!role || typeof role !== "object" || Array.isArray(role))
    throw new HttpError(400, "Укажите role");
  const value = { ...(role as Record<string, unknown>) };
  if (value.kind !== undefined && value.kind !== "chat")
    throw new HttpError(400, "Пользовательская роль может быть только chat");
  const hasRouter = typeof value.routerId === "string" && value.routerId.trim().length > 0;
  if (hasRouter && (typeof value.agent !== "string" || !value.agent.trim())) {
    value.agent = "projector";
  }
  if (
    typeof value.agent !== "string" ||
    (value.agent !== savedAgent && !isAgentBackend(value.agent))
  )
    throw new HttpError(400, "Агент недоступен");
  return value;
}

/** Built-in service roles and user-created chat roles. */
export const routes = [
  route({
    method: "GET",
    path: "/api/agent/roles",
    handler: () => roleSettings(),
  }),
  route({
    method: "POST",
    path: "/api/agent/roles",
    access: "write",
    status: 201,
    body: true,
    handler: ({ body }) => createChatRole(chatRoleFrom(body)),
  }),
  route({
    method: "POST",
    path: "/api/agent/roles/avatar",
    access: "write",
    status: 201,
    body: true,
    bodyLimit: 3 * 1024 * 1024,
    handler: ({ body }) => saveRoleAvatar(asString(body.base64), asString(body.mime)),
  }),
  route({
    method: "GET",
    path: "/api/agent/roles/avatars/:file",
    access: "public",
    handler: async ({ res, params }) => {
      const avatar = await readRoleAvatar(params.file!);
      if (!avatar) throw new HttpError(404, "Аватар роли не найден");
      res.writeHead(200, {
        "Content-Type": avatar.mime,
        "Content-Length": avatar.bytes.length,
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(avatar.bytes);
    },
  }),
  route({
    method: "PUT",
    path: "/api/agent/roles/order",
    access: "write",
    body: true,
    handler: ({ body }) => reorderChatRoles(roleIdsOf(body.ids)),
  }),
  route({
    method: "PUT",
    path: "/api/agent/roles/:id",
    access: "write",
    body: true,
    handler: async ({ params, body }) => {
      const id = params.id!;
      if (isServiceRoleId(id)) {
        const selection =
          body.selection && typeof body.selection === "object" && !Array.isArray(body.selection)
            ? body.selection
            : {};
        return saveServiceRole(id, selection, body.prompt, body.language, body.routerId);
      }
      const saved = await readAgentRole(id);
      const result = await saveChatRole(
        id,
        chatRoleFrom(body, saved?.kind === "chat" ? saved.agent : undefined),
      );
      const updatedRole = result.roles.find((role) => role.id === id && role.kind === "chat");
      if (updatedRole) {
        await syncBotsForRole(updatedRole, {
          previousDisplayName: saved?.kind === "chat" ? roleDisplayName(saved) : undefined,
          isShadowedInProject: async (projectId) =>
            Boolean(await readProjectAgentRole(projectId, id)),
        });
      }
      return result;
    },
  }),
  route({
    method: "DELETE",
    path: "/api/agent/roles/:id",
    access: "write",
    handler: ({ params }) => deleteChatRole(params.id!),
  }),
  route({
    method: "POST",
    path: "/api/agent/roles/:id/reset",
    access: "write",
    handler: ({ params }) => resetServiceRole(params.id!),
  }),
];
