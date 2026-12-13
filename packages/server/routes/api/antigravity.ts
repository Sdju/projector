import {
  antigravitySkillState,
  installAntigravitySkill,
  removeAntigravitySkill,
} from "../../modules/agents/antigravity/index.ts";
import { json, type RouteDefinition } from "../../modules/transport/index.ts";

/**
 * Antigravity endpoints: `/api/antigravity/skill` manages
 * `~/.gemini/config/skills/projector/SKILL.md`. Limits use the shared agent endpoint
 * (`/api/agent/usage/antigravity`), like every other agent.
 */
export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/antigravity/skill",
    handler: async ({ res }) => {
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, await antigravitySkillState());
    },
  },
  {
    method: "PUT",
    path: "/api/antigravity/skill",
    handler: async ({ res }) => {
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, await installAntigravitySkill());
    },
  },
  {
    method: "DELETE",
    path: "/api/antigravity/skill",
    handler: async ({ res }) => {
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, await removeAntigravitySkill());
    },
  },
];
