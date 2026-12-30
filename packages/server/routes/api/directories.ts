import { listDirectories } from "../../modules/directories/index.ts";

import { defineRoute } from "../../modules/api-route/index.ts";

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/directories",
    access: "read",
    denied: "Папки доступны только со страницы Projector",
    handler: ({ url }) =>
      listDirectories(
        url.searchParams.get("path") ?? "",
        url.searchParams.get("complete") === "true",
      ),
  }),
];
