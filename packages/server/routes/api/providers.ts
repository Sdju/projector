import {
  envFallbackFromProcess,
  loadPublicProviders,
  saveProviders,
} from "../../modules/providers/index.ts";
import type { OpenAIProviderWrite } from "../../modules/providers/index.ts";

import { defineRoute } from "../../modules/api-route/index.ts";

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/providers",
    handler: () => loadPublicProviders(envFallbackFromProcess()),
  }),
  defineRoute({
    method: "PUT",
    path: "/api/providers",
    body: true,
    handler: ({ body }) => {
      const providers = Array.isArray(body.providers) ? body.providers : [];
      return saveProviders(
        {
          activeProviderId:
            typeof body.activeProviderId === "string" ? body.activeProviderId : null,
          providers: providers as OpenAIProviderWrite[],
        },
        envFallbackFromProcess(),
      );
    },
  }),
];
