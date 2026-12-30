import { defineRoute, requireProject } from "../../modules/api-route/index.ts";
import { createCommandBridge, runAgent, sideRequestFrom } from "../../modules/agent/index.ts";

/**
 * A side question: a read-only answer about the current chat, held by the request itself. Unlike
 * `/api/agent` it creates no run record, writes no history and cannot be rejoined after a reload.
 */
export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/agent/side",
    access: "write",
    denied: "Вопрос в сторону доступен только со страницы Projector",
    body: true,
    handler: async ({ res, body, signal }) => {
      const request = sideRequestFrom(body);
      if (!request.projectId) throw new Error("Вопрос в сторону доступен в чате проекта");
      const project = await requireProject(request.projectId);

      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      const emit = (event: string, data: unknown) => {
        if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      emit("meta", { mode: "projector", chat: request.chat, readOnly: true });
      try {
        await runAgent({
          backend: "projector",
          side: true,
          chat: request.chat || undefined,
          scope: `editor:${project.id}`,
          projectId: project.id,
          cwd: project.path,
          message: request.message,
          history: request.history,
          selection: request.selection,
          providerId: request.providerId,
          commands: createCommandBridge(emit, signal),
          abort: signal,
          emit,
        });
      } catch (error) {
        if (!signal.aborted)
          emit("error", {
            error: error instanceof Error ? error.message : "Вопрос в сторону не удался",
          });
      } finally {
        if (!res.writableEnded) res.end();
      }
    },
  }),
];
