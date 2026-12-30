import {
  completeOnboarding,
  getOnboardingState,
  resetOnboarding,
} from "../../modules/onboarding/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/onboarding",
    handler: ({ url }) => getOnboardingState({ checkOnly: url.searchParams.get("check") === "1" }),
  }),
  defineRoute({
    method: "POST",
    path: "/api/onboarding/complete",
    body: true,
    handler: ({ body }) => {
      const enabledBackends = Array.isArray(body.enabledBackends)
        ? body.enabledBackends.filter((id): id is string => typeof id === "string")
        : undefined;
      return completeOnboarding({ enabledBackends });
    },
  }),
  defineRoute({
    method: "POST",
    path: "/api/onboarding/skip",
    handler: () => completeOnboarding({ skip: true }),
  }),
  defineRoute({
    method: "POST",
    path: "/api/onboarding/reset",
    handler: () => resetOnboarding(),
  }),
];
