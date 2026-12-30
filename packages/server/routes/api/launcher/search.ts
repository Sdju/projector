import { launchDetail, searchLauncher } from "../../../modules/launcher/index.ts";

import { defineRoute } from "../../../modules/api-route/index.ts";

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/launcher/search",
    handler: ({ url }) =>
      searchLauncher(url.searchParams.get("q") ?? "", {
        disk: url.searchParams.get("disk") !== "0",
      }),
  }),
  defineRoute({
    method: "GET",
    path: "/api/launcher/detail",
    handler: ({ url }) => launchDetail(url.searchParams.get("id") ?? ""),
  }),
];
