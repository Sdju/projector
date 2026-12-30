import {
  antigravitySkillState,
  installAntigravitySkill,
  removeAntigravitySkill,
} from "../../modules/agents/antigravity/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";

/**
 * Antigravity endpoints: `/api/antigravity/skill` manages
 * `~/.gemini/config/skills/projector/SKILL.md`. Limits use the shared agent endpoint
 * (`/api/agent/usage/antigravity`), like every other agent.
 */
export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/antigravity/skill",
    handler: () => antigravitySkillState(),
  }),
  defineRoute({
    method: "PUT",
    path: "/api/antigravity/skill",
    handler: () => installAntigravitySkill(),
  }),
  defineRoute({
    method: "DELETE",
    path: "/api/antigravity/skill",
    handler: () => removeAntigravitySkill(),
  }),
];
