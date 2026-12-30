import {
  type StartWorkflowRequest,
  type WorkflowRunControlRequest,
  isWorkflowSlotId,
} from "@ai-projector/core/modules/workflows/index.ts";
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { partsFrom } from "../../modules/agent/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { auditProjectTrust } from "../../modules/project-trust/index.ts";
import { asString, json, readBody } from "../../modules/transport/index.ts";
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

const route = createRouteBuilder({
  access: "read",
  denied: "Workflows доступны только со страницы Projector",
});

export const routes = [
  route({
    method: "GET",
    path: "/api/workflows",
    handler: ({ url }) => getWorkflowCatalog(url.searchParams.get("projectId") || undefined),
  }),
  route({
    method: "GET",
    path: "/api/workflows/slots",
    handler: async () => ({ overrides: await readSlotOverrides() }),
  }),
  route({
    method: "PUT",
    path: "/api/workflows/defaults",
    access: "write",
    body: true,
    handler: async ({ body }) => {
      await setWorkflowDefaults(
        asString(body.workflowId).trim(),
        asString(body.projectId).trim() || undefined,
        body.input,
      );
      return { ok: true };
    },
  }),
  route({
    method: "PUT",
    path: "/api/workflows/slots",
    access: "write",
    body: true,
    handler: async ({ body }) => {
      const slot = asString(body.slot).trim();
      if (!isWorkflowSlotId(slot)) {
        throw new HttpError(400, `Неизвестный слот workflow: "${slot}"`);
      }
      const workflowId =
        body.workflowId === null || body.workflowId === ""
          ? null
          : asString(body.workflowId).trim();
      const overrides = await writeSlotOverride(slot, workflowId);
      return { overrides };
    },
  }),
  route({
    method: "POST",
    path: "/api/workflows/fork",
    access: "write",
    status: 201,
    body: true,
    handler: async ({ body }) => {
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
      return created;
    },
  }),
  route({
    method: "POST",
    path: "/api/workflows/trust",
    access: "write",
    body: true,
    handler: async ({ body }) => {
      const projectId = asString(body.projectId).trim();
      if (!projectId) throw new HttpError(400, "Укажите projectId");
      const trusted = body.trusted === true;
      const state = await setProjectWorkflowTrust(projectId, trusted);
      await auditProjectTrust(projectId);
      return { projectTrust: state };
    },
  }),
  route({
    method: "GET",
    path: "/api/workflows/runs",
    handler: async ({ url }) => ({
      runs: await listWorkflowRuns({
        projectId: url.searchParams.get("projectId") || undefined,
        workflowId: url.searchParams.get("workflowId") || undefined,
        activeMerge: url.searchParams.get("activeMerge") || undefined,
      }),
    }),
  }),
  route({
    method: "POST",
    path: "/api/workflows/runs",
    access: "write",
    status: 201,
    body: true,
    handler: async ({ body }) => {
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
      return { run };
    },
  }),
  route({
    method: "GET",
    path: "/api/workflows/runs/:id",
    handler: async ({ params }) => {
      const id = params.id!;
      const run = await readWorkflowRun(id);
      if (!run) throw new HttpError(404, `Запуск workflow "${id}" не найден`);
      return { run };
    },
  }),
  route({
    method: "POST",
    path: "/api/workflows/runs/:id/stop",
    access: "write",
    handler: async ({ req, params }) => {
      const id = params.id!;
      const body = await readBody(req).catch(() => ({}) as Record<string, unknown>);
      const run = await controlWorkflowRun(id, {
        action: "stop",
        rev: typeof body.rev === "number" ? body.rev : undefined,
        requestId: asString(body.requestId).trim() || undefined,
      });
      return { run };
    },
  }),
  route({
    method: "POST",
    path: "/api/workflows/runs/:id/control",
    access: "write",
    body: true,
    handler: async ({ params, body }) => {
      const action = asString(body.action).trim();
      if (!["pause", "resume", "stop", "retry", "change-executor"].includes(action)) {
        throw new HttpError(400, "Неизвестное действие управления запуском");
      }
      const run = await controlWorkflowRun(params.id!, {
        ...body,
        action,
      } as unknown as WorkflowRunControlRequest);
      return { run };
    },
  }),
  route({
    method: "POST",
    path: "/api/workflows/runs/:id/answer",
    access: "write",
    body: true,
    handler: async ({ params, body }) => {
      const value = asString(body.value);
      if (body.rev !== undefined && (typeof body.rev !== "number" || !Number.isFinite(body.rev))) {
        throw new HttpError(400, "rev должен быть числом.");
      }
      const run = await answerWorkflowRun(
        params.id!,
        value,
        body.rev as number | undefined,
        undefined,
        asString(body.requestId).trim() || undefined,
        partsFrom(body.parts),
      );
      return { run };
    },
  }),
  route({
    method: "POST",
    path: "/api/workflows/runs/:id/canvas",
    access: "write",
    body: true,
    handler: async ({ res, params, body }) => {
      const id = params.id!;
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
        return { run };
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
  }),
  route({
    method: "DELETE",
    path: "/api/workflows/runs/:id",
    access: "write",
    handler: async ({ params }) => {
      await deleteWorkflowRun(params.id!);
      return { deleted: true };
    },
  }),
];
