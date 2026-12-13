import { normalizeReviewDiffOutput } from "@ai-projector/core/modules/workspace/index.ts";
import { accessAllowed } from "../../../../modules/access/index.ts";
import { HttpError } from "../../../../modules/http/index.ts";
import { findProject } from "../../../../modules/projects/index.ts";
import { json, readBody, type RouteDefinition } from "../../../../modules/transport/index.ts";
import {
  resolveSlotWorkflow,
  runSlotWorkflow,
  startWorkflow,
} from "../../../../modules/workflows/index.ts";

export const routes: RouteDefinition[] = [
  {
    method: "POST",
    path: "/api/projects/:id/workspace/review",
    handler: async ({ req, res, params }) => {
      const project = await findProject(params.id);
      if (!project) {
        json(res, 404, { error: "Проект не найден" });
        return;
      }
      if (!accessAllowed(req, true)) {
        throw new HttpError(403, "Операции доступны только со страницы Projector");
      }
      const body = await readBody(req);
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
      res.setHeader("Cache-Control", "no-store");

      if (body.wait === true) {
        const controller = new AbortController();
        res.on("close", () => {
          if (!res.writableEnded) controller.abort();
        });
        const { run, output } = await runSlotWorkflow("review.diff", {
          projectId: project.id,
          cwd: project.path,
          input,
          signal: controller.signal,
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
  },
];
