import { listProviderModels } from "../../../modules/providers/index.ts";
import { defineRoute } from "../../../modules/api-route/index.ts";
import { asString } from "../../../modules/transport/index.ts";

export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/providers/models",
    body: true,
    handler: async ({ body }) => {
      const list = await listProviderModels({
        id: asString(body.id),
        url: asString(body.url),
        kind: asString(body.kind),
        apiKey: asString(body.apiKey),
      });
      return { models: list.models, details: list.details };
    },
  }),
];
