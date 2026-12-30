import { envFallbackFromProcess, setActiveProvider } from "../../../modules/providers/index.ts";

import { defineRoute } from "../../../modules/api-route/index.ts";
import { asString } from "../../../modules/transport/index.ts";

export const routes = [
  defineRoute({
    method: "PATCH",
    path: "/api/providers/active",
    body: true,
    handler: ({ body }) => setActiveProvider(asString(body.id), envFallbackFromProcess()),
  }),
];
