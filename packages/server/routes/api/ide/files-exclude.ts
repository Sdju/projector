import { readFilesExclude, writeFilesExclude } from "../../../modules/workspace/index.ts";
import { createRouteBuilder } from "../../../modules/api-route/index.ts";

const route = createRouteBuilder({
  access: "read",
  denied: "Настройки доступны только со страницы Projector",
});

export const routes = [
  route({
    method: "GET",
    path: "/api/ide/files-exclude",
    handler: async () => ({ exclude: await readFilesExclude() }),
  }),
  route({
    method: "PUT",
    path: "/api/ide/files-exclude",
    access: "write",
    body: true,
    handler: async ({ body }) => ({ exclude: await writeFilesExclude(body.exclude ?? body) }),
  }),
];
