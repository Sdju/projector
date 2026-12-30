import { defineRoute, type ApiRouteContext } from "../../../../modules/api-route/index.ts";
import { canvasStore } from "../../../../modules/canvas/index.ts";
import { broadcastEvent } from "../../../../modules/events/index.ts";
import { json, readBody, type RouteDefinition } from "../../../../modules/transport/index.ts";

async function handle(
  { req, res, params, project: { id: project } }: ApiRouteContext<undefined, "param">,
  history = false,
) {
  const write = req.method !== "GET";
  const body = write ? await readBody(req) : undefined;
  const store = canvasStore();
  try {
    const id = params.canvasId;
    if (history) {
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
    json(res, 200, result);
  } finally {
    store.close();
  }
}
const route = (
  method: string,
  path: string,
  handler: (context: ApiRouteContext<undefined, "param">) => Promise<void> = handle,
) =>
  defineRoute({
    method,
    path,
    access: method === "GET" ? "read" : "write",
    denied: "Canvas доступен только из Projector",
    project: "param",
    handler,
  });

const path = "/api/projects/:id/canvases";
export const routes: RouteDefinition[] = [
  route("GET", path),
  route("POST", path),
  route("GET", path + "/:canvasId"),
  route("GET", path + "/:canvasId/history", (context) => handle(context, true)),
  route("PUT", path + "/:canvasId"),
  route("PATCH", path + "/:canvasId/data"),
];
