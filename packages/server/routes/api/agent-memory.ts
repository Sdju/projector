import { projectMemories, readMemory, writeMemory } from "../../modules/agents/projector/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";
import { asString } from "../../modules/transport/index.ts";

/** Notes of the Projector agent: `GET` lists them, `PUT` replaces the notes of one scope. */
export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/agent/memory",
    handler: async () => ({ user: await readMemory("user"), projects: await projectMemories() }),
  }),
  defineRoute({
    method: "PUT",
    path: "/api/agent/memory",
    body: true,
    handler: async ({ body }) => {
      const scope = body.scope === "project" ? "project" : "user";
      const project = asString(body.path);
      if (scope === "project" && !project) throw new HttpError(400, "Укажите проект");
      return { text: await writeMemory(scope, project || undefined, asString(body.text)) };
    },
  }),
];
