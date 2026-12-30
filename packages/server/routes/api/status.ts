import { listSnapshots } from "../../modules/processes/index.ts";

import { defineRoute } from "../../modules/api-route/index.ts";

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/status",
    handler: () => ({ processes: listSnapshots() }),
  }),
];
