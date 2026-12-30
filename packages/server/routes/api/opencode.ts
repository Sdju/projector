import { loadOpenCodeTrajectory } from "../../modules/agents/opencode/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";
import { loadAgentSession, projectWorktreeScope } from "../../modules/agent/index.ts";
import { splitFeaturePrompt } from "../../modules/agent-features/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { asString, json } from "../../modules/transport/index.ts";

/** OpenCode limits use the shared `/api/agent/usage/opencode`; this route only serves trajectories. */
export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/opencode/trajectory",
    access: "write",
    denied: "Траектория доступна только со страницы Projector",
    project: "input",
    body: true,
    bodyLimit: 16_384,
    handler: async ({ res, project, body, signal }) => {
      const sessionId = asString(body.sessionId);
      if (!sessionId) throw new HttpError(400, "Укажите sessionId");
      res.setHeader("Cache-Control", "no-store");
      try {
        if (res.destroyed) return;
        const result = await loadOpenCodeTrajectory(
          {
            sessionId,
            project: { cwd: project.path, worktrees: projectWorktreeScope(project.id) },
            format: body.format === "turns" ? "turns" : "records",
          },
          signal,
        );
        if (result.kind === "records") {
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(result.json);
          return;
        }
        const turns = await loadAgentSession("opencode", result.cwd, sessionId);
        const first = turns.find((turn) => turn.role === "user");
        if (first) {
          const { text, injected } = splitFeaturePrompt(first.text);
          first.text = text;
          if (injected) first.injected = injected;
        }
        if (!signal.aborted) json(res, 200, { turns });
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    },
  }),
];
