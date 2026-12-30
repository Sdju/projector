import { listHooks, readUserHooks, writeUserHooks } from "../../modules/agents/projector/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";
import { asString } from "../../modules/transport/index.ts";

/** Hooks of the Projector agent: `GET` the user's file and what applies to the project, `PUT` saves the file. */
export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/agent/hooks",
    handler: async ({ url }) => {
      const cwd = url.searchParams.get("path") || undefined;
      const hooks = (await listHooks(cwd)).map((item) => ({
        event: item.event,
        source: item.source,
        command: item.command,
        matcher: item.matcher?.source,
      }));
      return { text: await readUserHooks(), hooks };
    },
  }),
  defineRoute({
    method: "PUT",
    path: "/api/agent/hooks",
    body: true,
    handler: async ({ body }) => {
      await writeUserHooks(asString(body.text));
      return { ok: true };
    },
  }),
];
