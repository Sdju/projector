import { normalizeReviewDiffOutput } from "@ai-projector/core/modules/workspace/index.ts";
import { defineRoute } from "../../../../modules/api-route/index.ts";
import { HttpError } from "../../../../modules/http/index.ts";
import { json, type RouteDefinition } from "../../../../modules/transport/index.ts";
import {
  resolveSlotWorkflow,
  runSlotWorkflow,
  startWorkflow,
} from "../../../../modules/workflows/index.ts";

export const routes: RouteDefinition[] = [
  defineRoute({
    method: "POST",
    path: "/api/projects/:id/workspace/review",
    access: "write",
    denied: "Операции доступны только со страницы Projector",
    project: "param",
    body: true,
    handler: async ({ res, project, body, signal }) => {
      const input: Record<string, unknown> = {};
      if (
        body.scope === "auto" ||
        body.scope === "all" ||
        body.scope === "staged" ||
        body.scope === "working"
      ) {
        input.scope = body.scope;
      }
      if (typeof body.focus === "string" && body.focus.trim()) input.focus = body.focus.trim();
      if (typeof body.backend === "string" && body.backend.trim()) {
        input.backend = body.backend.trim();
      }
      if (typeof body.role === "string" && body.role.trim()) input.role = body.role.trim();
      if (typeof body.router === "string" && body.router.trim()) input.router = body.router.trim();

      if (body.wait === true) {
        const { run, output } = await runSlotWorkflow("review.diff", {
          projectId: project.id,
          cwd: project.path,
          input,
          signal,
        });
        json(res, 200, { run, ...normalizeReviewDiffOutput(output) });
        return;
      }

      const resolved = await resolveSlotWorkflow("review.diff", project.id);
      if (!resolved) {
        throw new HttpError(404, 'Для слота "review.diff" не назначен workflow.');
      }
      const run = await startWorkflow({
        workflowId: resolved.descriptor.id,
        projectId: project.id,
        cwd: project.path,
        slot: "review.diff",
        input,
      });
      json(res, 201, { run });
    },
  }),
];
