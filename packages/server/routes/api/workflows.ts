import {
  type StartWorkflowRequest,
  type WorkflowRunControlRequest,
  isWorkflowSlotId,
} from "@ai-projector/core/modules/workflows/index.ts";
import { accessAllowed } from "../../modules/access/index.ts";
import { partsFrom } from "../../modules/agent/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { auditProjectTrust } from "../../modules/project-trust/index.ts";
import { asString, json, readBody } from "../../modules/transport/index.ts";
import type { RouteContext, RouteDefinition } from "../../modules/transport/index.ts";
import {
  canvasWorktree,
  withMergeWorkflow,
  answerWorkflowRun,
  controlWorkflowRun,
  deleteWorkflowRun,
  forkWorkflow,
  getWorkflowCatalog,
  listWorkflowRuns,
  normalizeStepOverrides,
  readSlotOverrides,
  readWorkflowRun,
  setProjectWorkflowTrust,
  setWorkflowDefaults,
  startWorkflow,
  writeSlotOverride,
} from "../../modules/workflows/index.ts";

const pageOnly = (req: RouteContext["req"], change = false) => {
  if (!accessAllowed(req, change)) {
    throw new HttpError(403, "Workflows доступны только со страницы Projector");
  }
};

export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/workflows",
    handler: async ({ req, res, url }) => {
      pageOnly(req);
      res.setHeader("Cache-Control", "no-store");
      const projectId = url.searchParams.get("projectId") || undefined;
      json(res, 200, await getWorkflowCatalog(projectId));
    },
  },
  {
    method: "GET",
    path: "/api/workflows/slots",
    handler: async ({ req, res }) => {
      pageOnly(req);
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { overrides: await readSlotOverrides() });
    },
  },
  {
    method: "PUT",
    path: "/api/workflows/defaults",
    handler: async ({ req, res }) => {
      pageOnly(req, true);
      const body = await readBody(req);
      await setWorkflowDefaults(
        asString(body.workflowId).trim(),
        asString(body.projectId).trim() || undefined,
        body.input,
      );
      json(res, 200, { ok: true });
    },
  },
  {
    method: "PUT",
    path: "/api/workflows/slots",
    handler: async ({ req, res }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const body = await readBody(req);
      const slot = asString(body.slot).trim();
      if (!isWorkflowSlotId(slot)) {
        throw new HttpError(400, `Неизвестный слот workflow: "${slot}"`);
      }
      const workflowId =
        body.workflowId === null || body.workflowId === ""
          ? null
          : asString(body.workflowId).trim();
      const overrides = await writeSlotOverride(slot, workflowId);
      json(res, 200, { overrides });
    },
  },
  {
    method: "POST",
    path: "/api/workflows/fork",
    handler: async ({ req, res }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const body = await readBody(req);
      const sourceId = asString(body.sourceId).trim();
      const target = body.target === "project" ? "project" : "user";
      const projectId = asString(body.projectId).trim() || undefined;
      const fileName = asString(body.fileName).trim() || undefined;
      const newId = asString(body.newId).trim() || undefined;
      if (!sourceId) throw new HttpError(400, "Укажите sourceId для форка");
      const created = await forkWorkflow({ sourceId, target, projectId, fileName, newId });
      if (target === "project" && projectId) {
        await setProjectWorkflowTrust(projectId, true);
        await auditProjectTrust(projectId);
      }
      json(res, 201, created);
    },
  },
  {
    method: "POST",
    path: "/api/workflows/trust",
    handler: async ({ req, res }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const body = await readBody(req);
      const projectId = asString(body.projectId).trim();
      if (!projectId) throw new HttpError(400, "Укажите projectId");
      const trusted = body.trusted === true;
      const state = await setProjectWorkflowTrust(projectId, trusted);
      await auditProjectTrust(projectId);
      json(res, 200, { projectTrust: state });
    },
  },
  {
    method: "GET",
    path: "/api/workflows/runs",
    handler: async ({ req, res, url }) => {
      pageOnly(req);
      res.setHeader("Cache-Control", "no-store");
      const projectId = url.searchParams.get("projectId") || undefined;
      const workflowId = url.searchParams.get("workflowId") || undefined;
      json(res, 200, {
        runs: await listWorkflowRuns({
          projectId,
          workflowId,
          activeMerge: url.searchParams.get("activeMerge") || undefined,
        }),
      });
    },
  },
  {
    method: "POST",
    path: "/api/workflows/runs",
    handler: async ({ req, res }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const body = await readBody(req);
      const workflowId = asString(body.workflowId).trim();
      if (!workflowId) throw new HttpError(400, "Укажите workflowId");
      const projectId = asString(body.projectId).trim() || undefined;
      const resumeFromRunId = asString(body.resumeFromRunId).trim() || undefined;
      const fromStepId = asString(body.fromStepId).trim() || undefined;
      const requestId = asString(body.requestId).trim() || undefined;
      const stepOverrides = normalizeStepOverrides(body.stepOverrides);
      const run = await startWorkflow({
        workflowId,
        projectId,
        canvas: body.canvas as StartWorkflowRequest["canvas"],
        useDefaults: body.useDefaults !== false,
        input: body.input,
        parts: partsFrom(body.parts),
        resumeFromRunId,
        fromStepId,
        stepOverrides,
        requestId,
      });
      json(res, 201, { run });
    },
  },
  {
    method: "GET",
    path: "/api/workflows/runs/:id",
    handler: async ({ req, res, params }) => {
      pageOnly(req);
      res.setHeader("Cache-Control", "no-store");
      const id = decodeURIComponent(params.id ?? "");
      const run = await readWorkflowRun(id);
      if (!run) throw new HttpError(404, `Запуск workflow "${id}" не найден`);
      json(res, 200, { run });
    },
  },
  {
    method: "POST",
    path: "/api/workflows/runs/:id/stop",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const id = decodeURIComponent(params.id ?? "");
      const body = await readBody(req).catch(() => ({}) as Record<string, unknown>);
      const run = await controlWorkflowRun(id, {
        action: "stop",
        rev: typeof body.rev === "number" ? body.rev : undefined,
        requestId: asString(body.requestId).trim() || undefined,
      });
      json(res, 200, { run });
    },
  },
  {
    method: "POST",
    path: "/api/workflows/runs/:id/control",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const id = decodeURIComponent(params.id ?? "");
      const body = await readBody(req);
      const action = asString(body.action).trim();
      if (!["pause", "resume", "stop", "retry", "change-executor"].includes(action)) {
        throw new HttpError(400, "Неизвестное действие управления запуском");
      }
      const run = await controlWorkflowRun(id, {
        ...body,
        action,
      } as unknown as WorkflowRunControlRequest);
      json(res, 200, { run });
    },
  },
  {
    method: "POST",
    path: "/api/workflows/runs/:id/answer",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const id = decodeURIComponent(params.id ?? "");
      const body = await readBody(req);
      const value = asString(body.value);
      if (body.rev !== undefined && (typeof body.rev !== "number" || !Number.isFinite(body.rev))) {
        throw new HttpError(400, "rev должен быть числом.");
      }
      const run = await answerWorkflowRun(
        id,
        value,
        body.rev as number | undefined,
        undefined,
        asString(body.requestId).trim() || undefined,
        partsFrom(body.parts),
      );
      json(res, 200, { run });
    },
  },
  {
    method: "POST",
    path: "/api/workflows/runs/:id/canvas",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const body = await readBody(req);
      const id = decodeURIComponent(params.id ?? "");
      const binding = { id: asString(body.canvasId), blockId: asString(body.blockId) };
      if (
        body.action === "answer" &&
        typeof body.value === "string" &&
        typeof body.rev === "number"
      ) {
        const run = await answerWorkflowRun(
          id,
          body.value,
          body.rev,
          binding,
          asString(body.requestId).trim() || undefined,
          partsFrom(body.parts),
        );
        json(res, 200, { run });
        return;
      }
      if (body.action !== "diff" && body.action !== "merge" && body.action !== "discard")
        throw new HttpError(400, "Неизвестное действие");
      const copy = asString(body.worktreeId);
      const result =
        body.action === "merge"
          ? await withMergeWorkflow(
              (policy) => canvasWorktree(id, binding, copy, "merge", policy),
              body.interactive === true,
            )
          : await canvasWorktree(id, binding, copy, body.action);
      json(res, "runId" in result ? 202 : 200, result);
    },
  },
  {
    method: "DELETE",
    path: "/api/workflows/runs/:id",
    handler: async ({ req, res, params }) => {
      pageOnly(req, true);
      res.setHeader("Cache-Control", "no-store");
      const id = decodeURIComponent(params.id ?? "");
      await deleteWorkflowRun(id);
      json(res, 200, { deleted: true });
    },
  },
];
