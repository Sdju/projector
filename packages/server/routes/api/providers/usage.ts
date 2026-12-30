import { providerUsage } from "../../../modules/providers/index.ts";
import { defineRoute } from "../../../modules/api-route/index.ts";

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/providers/usage",
    handler: ({ url }) => providerUsage(url.searchParams.get("id")?.trim() || undefined),
  }),
];
