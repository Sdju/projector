import {
  projectAppearanceState,
  setProjectAppearanceTrust,
  writeProjectAppearance,
} from "../../../../modules/project-appearance/index.ts";
import { createRouteBuilder } from "../../../../modules/api-route/index.ts";
import { auditProjectTrust } from "../../../../modules/project-trust/index.ts";
import { HttpError } from "../../../../modules/http/index.ts";
import type { RouteDefinition } from "../../../../modules/transport/index.ts";

const route = createRouteBuilder({
  denied: "Оформление проекта доступно только со страницы Projector",
});

/** Project `.projector/appearance.json`: colour scheme and font overrides with a trust gate. */
export const routes: RouteDefinition[] = [
  route({
    method: "GET",
    path: "/api/projects/:id/appearance",
    access: "read",
    project: "param",
    handler: ({ project }) => projectAppearanceState(project.id),
  }),
  route({
    method: "PUT",
    path: "/api/projects/:id/appearance",
    access: "write",
    project: "param",
    body: true,
    handler: async ({ project, body }) => {
      const state = await writeProjectAppearance(project.id, body);
      void auditProjectTrust(project.id);
      return state;
    },
  }),
  route({
    method: "PUT",
    path: "/api/projects/:id/appearance/trust",
    access: "write",
    project: "param",
    body: true,
    handler: async ({ project, body }) => {
      if (typeof body.trusted !== "boolean")
        throw new HttpError(400, "trusted должен быть boolean");
      const state = await setProjectAppearanceTrust(project.id, body.trusted);
      void auditProjectTrust(project.id);
      return state;
    },
  }),
];
