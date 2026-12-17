import { listLiveRuns, listRecentRuns } from "../../modules/agent/index.ts";
import { listAllBotItemsService } from "../../modules/agent-routines/index.ts";
import { json } from "../../modules/transport/index.ts";
import type { RouteDefinition } from "../../modules/transport/index.ts";

/** Live runs, recent completed runs and bot obligations for the shared work center feed. */
export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/agent/runs",
    handler: async ({ res }) => {
      const [runs, recent, items] = await Promise.all([
        listLiveRuns(),
        listRecentRuns(),
        listAllBotItemsService(),
      ]);
      json(res, 200, { runs, recent, items });
    },
  },
];
