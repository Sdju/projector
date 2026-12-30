import {
  createProjectRole,
  deleteProjectRole,
  projectRoleState,
  reorderProjectRoles,
  roleIdsOf,
  saveProjectRole,
  setProjectRoleTrust,
} from "../../modules/agent-roles/index.ts";
import { isAgentBackend } from "../../modules/agent/index.ts";
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { auditProjectTrust } from "../../modules/project-trust/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { json } from "../../modules/transport/index.ts";
import type { RouteDefinition } from "../../modules/transport/index.ts";

const route = createRouteBuilder({ denied: "Роли проекта доступны только со страницы Projector" });

function roleFrom(body: Record<string, unknown>, savedAgent?: string): Record<string, unknown> {
  const role = body.role;
  if (!role || typeof role !== "object" || Array.isArray(role))
    throw new HttpError(400, "Укажите role");
  const value = role as Record<string, unknown>;
  if (value.kind !== undefined && value.kind !== "chat")
    throw new HttpError(400, "Роль проекта может быть только chat");
  if (
    typeof value.agent !== "string" ||
    (value.agent !== savedAgent && !isAgentBackend(value.agent))
  )
    throw new HttpError(400, "Агент недоступен");
  return value;
}

/** Roles stored in a project's `.projector/roles.json` and the trust decision for that file. */
export const routes: RouteDefinition[] = [
  route({
    method: "GET",
    path: "/api/agent/project-roles",
    access: "read",
    project: "input",
    handler: ({ project }) => projectRoleState(project.id),
  }),
  route({
    method: "POST",
    path: "/api/agent/project-roles",
    access: "write",
    project: "input",
    body: true,
    handler: async ({ res, project, body }) => {
      const state = await createProjectRole(project.id, roleFrom(body));
      void auditProjectTrust(project.id);
      json(res, 201, state);
    },
  }),
  route({
    method: "PUT",
    path: "/api/agent/project-roles/trust",
    access: "write",
    project: "input",
    body: true,
    handler: async ({ project, body }) => {
      if (typeof body.trusted !== "boolean")
        throw new HttpError(400, "trusted должен быть boolean");
      const state = await setProjectRoleTrust(project.id, body.trusted);
      void auditProjectTrust(project.id);
      return state;
    },
  }),
  route({
    method: "PUT",
    path: "/api/agent/project-roles/order",
    access: "write",
    project: "input",
    body: true,
    handler: async ({ project, body }) => {
      const state = await reorderProjectRoles(project.id, roleIdsOf(body.ids));
      void auditProjectTrust(project.id);
      return state;
    },
  }),
  route({
    method: "PUT",
    path: "/api/agent/project-roles/:id",
    access: "write",
    project: "input",
    body: true,
    handler: async ({ params, project, body }) => {
      const id = params.id!;
      const saved = (await projectRoleState(project.id)).roles.find((role) => role.id === id);
      const state = await saveProjectRole(project.id, id, roleFrom(body, saved?.agent));
      void auditProjectTrust(project.id);
      return state;
    },
  }),
  route({
    method: "DELETE",
    path: "/api/agent/project-roles/:id",
    access: "write",
    project: "input",
    handler: async ({ params, project }) => {
      const state = await deleteProjectRole(project.id, params.id!);
      void auditProjectTrust(project.id);
      return state;
    },
  }),
];
