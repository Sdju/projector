import {
  createPreset,
  createProjectPreset,
  deletePreset,
  deleteProjectPreset,
  presetBundle,
  savePreset,
  saveProjectPreset,
  setProjectPresetTrust,
} from "../../modules/agent-presets/index.ts";
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { auditProjectTrust } from "../../modules/project-trust/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { json } from "../../modules/transport/index.ts";
import type { RouteDefinition } from "../../modules/transport/index.ts";

const route = createRouteBuilder({ denied: "Пресеты доступны только со страницы Projector" });

function presetFrom(body: Record<string, unknown>): Record<string, unknown> {
  const preset = body.preset;
  if (!preset || typeof preset !== "object" || Array.isArray(preset))
    throw new HttpError(400, "Укажите preset");
  return preset as Record<string, unknown>;
}

/** Starter requests of every agent: the user's presets and a project's trusted file. */
export const routes: RouteDefinition[] = [
  route({
    method: "GET",
    path: "/api/agent/presets",
    access: "read",
    project: "optional-input",
    handler: ({ project }) => presetBundle(project?.id),
  }),
  route({
    method: "POST",
    path: "/api/agent/presets",
    access: "write",
    project: "optional-input",
    body: true,
    handler: async ({ res, project, body }) => {
      if (project) await createProjectPreset(project.id, presetFrom(body));
      else await createPreset(presetFrom(body));
      if (project) void auditProjectTrust(project.id);
      json(res, 201, await presetBundle(project?.id));
    },
  }),
  route({
    method: "PUT",
    path: "/api/agent/presets/trust",
    access: "write",
    project: "input",
    body: true,
    handler: async ({ project, body }) => {
      if (typeof body.trusted !== "boolean")
        throw new HttpError(400, "trusted должен быть boolean");
      await setProjectPresetTrust(project.id, body.trusted);
      void auditProjectTrust(project.id);
      return presetBundle(project.id);
    },
  }),
  route({
    method: "PUT",
    path: "/api/agent/presets/:id",
    access: "write",
    project: "optional-input",
    body: true,
    handler: async ({ params, project, body }) => {
      if (project) await saveProjectPreset(project.id, params.id!, presetFrom(body));
      else await savePreset(params.id!, presetFrom(body));
      if (project) void auditProjectTrust(project.id);
      return presetBundle(project?.id);
    },
  }),
  route({
    method: "DELETE",
    path: "/api/agent/presets/:id",
    access: "write",
    project: "optional-input",
    handler: async ({ params, project }) => {
      if (project) await deleteProjectPreset(project.id, params.id!);
      else await deletePreset(params.id!);
      if (project) void auditProjectTrust(project.id);
      return presetBundle(project?.id);
    },
  }),
];
