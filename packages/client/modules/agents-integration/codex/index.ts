import type { ClientAgent } from "../catalog/index.ts";

/** Codex limits come from the shared pipeline: the server watch owns the timer and labels. */
export const codexAgent: ClientAgent = {
  backend: "codex",
  program: "codex",
  title: "Codex",
  caption: "Запустит агента OpenAI Codex",
  icon: "simple-icons:openai",
};
