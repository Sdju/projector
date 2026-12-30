import {
  dockerSnapshot,
  configureDocker,
  bindDocker,
  dockerAction,
  dockerLogs,
  startDockerDaemon,
} from "../../modules/docker/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { broadcastEvent } from "../../modules/events/index.ts";

const route = createRouteBuilder({ denied: "Docker-действия доступны со страницы Projector" });

export const routes = [
  route({
    method: "GET",
    path: "/api/docker",
    project: "optional-input",
    handler: ({ project, url }) =>
      dockerSnapshot(project, url.searchParams.get("context") ?? undefined),
  }),
  route({
    method: "PUT",
    path: "/api/docker/settings",
    access: "write",
    project: "optional-input",
    body: true,
    handler: async ({ body }) => {
      const result = await configureDocker(body);
      broadcastEvent("docker-changed", { at: Date.now() });
      return result;
    },
  }),
  route({
    method: "PUT",
    path: "/api/docker/binding",
    access: "write",
    project: "input",
    body: true,
    handler: async ({ project, body }) => {
      const binding = await bindDocker(project.id, project.path, body);
      broadcastEvent("docker-changed", { at: Date.now(), projectId: project.id });
      return { binding };
    },
  }),
  route({
    method: "POST",
    path: "/api/docker/action",
    access: "write",
    status: 201,
    project: "input",
    body: true,
    handler: async ({ project, body }) => {
      const result = await dockerAction(project, body);
      broadcastEvent("docker-changed", { at: Date.now(), projectId: project.id });
      return result;
    },
  }),
  route({
    method: "POST",
    path: "/api/docker/daemon/start",
    access: "write",
    project: "optional-input",
    body: true,
    handler: async ({ body }) => {
      if (typeof body.context !== "string") throw new HttpError(400, "Укажите Docker context");
      const result = await startDockerDaemon(body.context);
      broadcastEvent("docker-changed", { at: Date.now() });
      return result;
    },
  }),
  route({
    method: "GET",
    path: "/api/docker/logs",
    project: "optional-input",
    handler: ({ url }) =>
      dockerLogs(url.searchParams.get("context") ?? "", url.searchParams.get("containerId") ?? ""),
  }),
];
