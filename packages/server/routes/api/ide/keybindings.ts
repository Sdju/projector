import { readKeybindings, writeKeybindings } from "../../../modules/ide/index.ts";
import { createRouteBuilder } from "../../../modules/api-route/index.ts";

const route = createRouteBuilder({
  access: "read",
  denied: "Настройки доступны только со страницы Projector",
});

export const routes = [
  route({
    method: "GET",
    path: "/api/ide/keybindings",
    handler: () => readKeybindings(),
  }),
  route({
    method: "PUT",
    path: "/api/ide/keybindings",
    access: "write",
    body: true,
    handler: ({ body }) => writeKeybindings(body.bindings),
  }),
];
