import {
  projectWidgetData,
  projectWidgetState,
  setProjectWidgetTrust,
} from "../../modules/project-widgets/index.ts";
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { auditProjectTrust } from "../../modules/project-trust/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { asString } from "../../modules/transport/index.ts";
import type { RouteDefinition } from "../../modules/transport/index.ts";

const route = createRouteBuilder({
  denied: "Виджеты проекта доступны только со страницы Projector",
});

/** Widgets stored in a project's `.projector/widgets.json`, their data files and the trust decision. */
export const routes: RouteDefinition[] = [
  route({
    method: "GET",
    path: "/api/agent/project-widgets",
    access: "read",
    project: "input",
    handler: ({ project }) => projectWidgetState(project.id),
  }),
  route({
    method: "PUT",
    path: "/api/agent/project-widgets/trust",
    access: "write",
    project: "input",
    body: true,
    handler: async ({ project, body }) => {
      if (typeof body.trusted !== "boolean")
        throw new HttpError(400, "trusted должен быть boolean");
      const state = await setProjectWidgetTrust(project.id, body.trusted);
      void auditProjectTrust(project.id);
      return state;
    },
  }),
  route({
    method: "GET",
    path: "/api/agent/project-widgets/data",
    access: "read",
    project: "input",
    handler: ({ url, project }) => {
      const name = asString(url.searchParams.get("widget"));
      if (!name) throw new HttpError(400, "Укажите widget");
      return projectWidgetData(project.id, name);
    },
  }),
];
