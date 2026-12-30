import { readEditorSettings, writeEditorSettings } from "../../../modules/ide/index.ts";
import { createRouteBuilder } from "../../../modules/api-route/index.ts";

const route = createRouteBuilder({
  access: "read",
  denied: "Настройки доступны только со страницы Projector",
});

export const routes = [
  route({
    method: "GET",
    path: "/api/ide/editor",
    handler: () => readEditorSettings(),
  }),
  route({
    method: "PUT",
    path: "/api/ide/editor",
    access: "write",
    body: true,
    handler: ({ body }) => writeEditorSettings(body.theme),
  }),
];
