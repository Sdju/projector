import { configureWebSearch, webSearchSettings } from "../../modules/agents/projector/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";

/** Web search of the Projector agent: `GET` the chosen service, `PUT` changes it and the key. */
export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/agent/web",
    handler: () => webSearchSettings(),
  }),
  defineRoute({
    method: "PUT",
    path: "/api/agent/web",
    body: true,
    handler: ({ body }) => configureWebSearch(body),
  }),
];
