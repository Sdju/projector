import type { ClientAgent } from "../catalog/index.ts";
import { readKimiPlan } from "./plan.ts";

/** Kimi limits come from the shared pipeline: the server watch owns the timer and window labels. */
export const kimiAgent: ClientAgent = {
  backend: "kimi",
  program: "kimi",
  title: "Kimi",
  caption: "Запустит агента Kimi Code",
  icon: "simple-icons:kimi",
  plan: readKimiPlan,
};
