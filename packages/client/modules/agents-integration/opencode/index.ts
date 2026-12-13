import type { ClientAgent } from "../catalog/index.ts";

/** OpenCode limits come from the shared pipeline: the server watch owns the timer and labels. */
export const opencodeAgent: ClientAgent = {
  backend: "opencode",
  program: "opencode",
  title: "OpenCode",
  caption: "Запустит агента OpenCode",
  icon: "simple-icons:opencode",
};
