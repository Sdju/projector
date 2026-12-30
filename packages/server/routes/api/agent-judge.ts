import { readJudgeSettings, writeJudgeSettings } from "../../modules/judge/index.ts";
import { createRouteBuilder } from "../../modules/api-route/index.ts";

const route = createRouteBuilder({ denied: "Судья доступен только со страницы Projector" });

/** Global Projector Judge settings; a chat may override them in its own history. */
export const routes = [
  route({
    method: "GET",
    path: "/api/agent/judge",
    access: "read",
    handler: () => readJudgeSettings(),
  }),
  route({
    method: "PUT",
    path: "/api/agent/judge",
    access: "write",
    body: true,
    handler: ({ body }) => writeJudgeSettings(body),
  }),
];
