import { listLiveRuns, listRecentRuns } from "../../modules/agent/index.ts";
import { listAllBotItemsService } from "../../modules/agent-routines/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";

/** Live runs, recent completed runs and bot obligations for the shared work center feed. */
export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/agent/runs",
    handler: async () => {
      const [runs, recent, items] = await Promise.all([
        listLiveRuns(),
        listRecentRuns(),
        listAllBotItemsService(),
      ]);
      return { runs, recent, items };
    },
  }),
];
