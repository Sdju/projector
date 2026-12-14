import type { ClientAgent } from "../catalog/index.ts";
import AntigravitySkillSettings from "./ui/AntigravitySkillSettings.vue";

export { AntigravitySkillSettings };

/** Limits come from the shared pipeline; only the optional skill is Antigravity-specific here. */
export const antigravityAgent: ClientAgent = {
  backend: "antigravity",
  program: "agy",
  title: "Antigravity",
  caption: "Запустит агента Antigravity (agy)",
  icon: "simple-icons:antigravity",
  settings: AntigravitySkillSettings,
  settingsTitle: "Навык для Antigravity",
};
