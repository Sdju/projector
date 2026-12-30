import { inspectProject, inspectProjectCommands } from "../../modules/projects/index.ts";

import { defineRoute } from "../../modules/api-route/index.ts";
import { asString } from "../../modules/transport/index.ts";

export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/inspect/commands",
    body: true,
    handler: async ({ body }) => ({ commands: await inspectProjectCommands(asString(body.path)) }),
  }),
  defineRoute({
    method: "POST",
    path: "/api/inspect",
    body: true,
    handler: ({ body }) => inspectProject(asString(body.path)),
  }),
];
