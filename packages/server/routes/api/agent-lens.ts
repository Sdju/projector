import { defineRoute } from "../../modules/api-route/index.ts";
import { lensRequestFrom } from "../../modules/agent/index.ts";
import { runLens } from "../../modules/agents/projector/index.ts";

/**
 * Lens: a short caption of the chat's current work, held by the request itself. Unlike `/api/agent`
 * it creates no run record and writes no history; it only reads what the page already shows.
 */
export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/agent/lens",
    access: "write",
    denied: "Lens доступен только со страницы Projector",
    body: true,
    handler: async ({ body, signal }) => {
      const request = lensRequestFrom(body);
      if (!request.history.length && !request.busy)
        throw new Error("Пока нечего показывать: в чате ещё нет работы");
      const text = await runLens({
        ...request,
        signal,
        explicit: body.explicit === true,
      });
      return { text, at: Date.now() };
    },
  }),
];
