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
import { accessAllowed } from "../../modules/access/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { asString, json, readBody } from "../../modules/transport/index.ts";
import type { RouteDefinition } from "../../modules/transport/index.ts";
import { isServiceRoleId, roleDisplayName } from "@ai-projector/core/modules/agent-role/index.ts";

const pageOnly = (req: Parameters<typeof accessAllowed>[0], change = false) => {
  if (!accessAllowed(req, change))
    throw new HttpError(403, "Роли доступны только со страницы Projector");
};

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
export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/agent/roles",
    handler: async ({ req, res }) => {
      pageOnly(req);
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, await roleSettings());
    },
  },
  {
    method: "POST",
    path: "/api/agent/roles",
    handler: async ({ req, res }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      try {
        json(res, 201, await createChatRole(chatRoleFrom(await readBody(req))));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, error instanceof Error ? error.message : "Неверная роль");
      }
    },
  },
  {
    method: "POST",
    path: "/api/agent/roles/avatar",
    handler: async ({ req, res }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const body = await readBody(req, 3 * 1024 * 1024);
      try {
        json(res, 201, await saveRoleAvatar(asString(body.base64), asString(body.mime)));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, error instanceof Error ? error.message : "Неверное изображение");
      }
    },
  },
  {
    method: "GET",
    path: "/api/agent/roles/avatars/:file",
    handler: async ({ res, params }) => {
      const file = decodeURIComponent(params.file ?? "");
      const avatar = await readRoleAvatar(file);
      if (!avatar) throw new HttpError(404, "Аватар роли не найден");
      res.writeHead(200, {
        "Content-Type": avatar.mime,
        "Content-Length": avatar.bytes.length,
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(avatar.bytes);
    },
  },
  {
    method: "PUT",
    path: "/api/agent/roles/order",
    handler: async ({ req, res }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      try {
        json(res, 200, await reorderChatRoles(roleIdsOf((await readBody(req)).ids)));
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : "Неверный порядок ролей");
      }
    },
  },
  {
    method: "PUT",
    path: "/api/agent/roles/:id",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const id = decodeURIComponent(params.id ?? "");
      const body = await readBody(req);
      try {
        if (isServiceRoleId(id)) {
          const selection =
            body.selection && typeof body.selection === "object" && !Array.isArray(body.selection)
              ? body.selection
              : {};
          json(
            res,
            200,
            await saveServiceRole(id, selection, body.prompt, body.language, body.routerId),
          );
        } else {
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
          json(res, 200, result);
        }
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(
          400,
          error instanceof Error ? error.message : "Неверные настройки роли",
        );
      }
    },
  },
  {
    method: "DELETE",
    path: "/api/agent/roles/:id",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const id = decodeURIComponent(params.id ?? "");
      try {
        json(res, 200, await deleteChatRole(id));
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : "Неверная роль");
      }
    },
  },
  {
    method: "POST",
    path: "/api/agent/roles/:id/reset",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const id = decodeURIComponent(params.id ?? "");
      try {
        json(res, 200, await resetServiceRole(id));
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : "Неверная роль");
      }
    },
  },
];
