import {
  completeOnboarding,
  getOnboardingState,
  resetOnboarding,
} from "../../modules/onboarding/index.ts";
import { json, readBody, type RouteDefinition } from "../../modules/transport/index.ts";

export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/onboarding",
    handler: async ({ url, res }) => {
      const checkOnly = url.searchParams.get("check") === "1";
      json(res, 200, await getOnboardingState({ checkOnly }));
    },
  },
  {
    method: "POST",
    path: "/api/onboarding/complete",
    handler: async ({ req, res }) => {
      const body = await readBody(req);
      const enabledBackends = Array.isArray(body.enabledBackends)
        ? body.enabledBackends.filter((id): id is string => typeof id === "string")
        : undefined;
      json(res, 200, await completeOnboarding({ enabledBackends }));
    },
  },
  {
    method: "POST",
    path: "/api/onboarding/skip",
    handler: async ({ res }) => {
      json(res, 200, await completeOnboarding({ skip: true }));
    },
  },
  {
    method: "POST",
    path: "/api/onboarding/reset",
    handler: async ({ res }) => {
      json(res, 200, await resetOnboarding());
    },
  },
];
