import { accessAllowed } from "../../../../modules/access/index.ts";
import { canvasStore } from "../../../../modules/canvas/index.ts";
import { broadcastEvent } from "../../../../modules/events/index.ts";
import { HttpError } from "../../../../modules/http/index.ts";
import { findProject } from "../../../../modules/projects/index.ts";
import {
  json,
  readBody,
  type RouteContext,
  type RouteDefinition,
} from "../../../../modules/transport/index.ts";

async function handle({ req, res, params }: RouteContext, history = false) {
  const write = req.method !== "GET";
  if (!accessAllowed(req, write)) throw new HttpError(403, "Canvas доступен только из Projector");
  if (!(await findProject(params.id))) throw new HttpError(404, "Проект не найден");
  const body = write ? await readBody(req) : undefined;
  const store = canvasStore();
  try {
    const project = params.id;
    const id = params.canvasId;
    if (history) {
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, store.history(project, id));
      return;
    }
    const result = write
      ? id
        ? req.method === "PATCH"
          ? store.patchData(project, id, body)
          : store.patch(project, id, body)
        : store.create(project, body)
      : id
        ? store.read(project, id)
        : store.list(project);
    if (write && !Array.isArray(result))
      broadcastEvent("canvas-changed", {
        projectId: project,
        id: result.id,
        revision: result.revision,
      });
    res.setHeader("Cache-Control", "no-store");
    json(res, 200, result);
  } finally {
    store.close();
  }
}
const path = "/api/projects/:id/canvases";
export const routes: RouteDefinition[] = [
  { method: "GET", path, handler: handle },
  { method: "POST", path, handler: handle },
  { method: "GET", path: path + "/:canvasId", handler: handle },
  { method: "GET", path: path + "/:canvasId/history", handler: (ctx) => handle(ctx, true) },
  { method: "PUT", path: path + "/:canvasId", handler: handle },
  { method: "PATCH", path: path + "/:canvasId/data", handler: handle },
];
