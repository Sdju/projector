import { readWatchedUsage } from "../../modules/usage-watch/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";

/**
 * `?fresh=1` is the user's refresh: it skips the interval and the backoff. `?fresh=auto` is an
 * automatic one (after a turn, opening analytics): it skips the interval but keeps the backoff.
 */
function freshOf(url: URL): boolean | "auto" {
  const fresh = url.searchParams.get("fresh");
  return fresh === "1" ? true : fresh === "auto" ? "auto" : false;
}

/**
 * Limits of any agent with a provider, built-in or plugin. The server watch reads them on its own
 * clock, so this endpoint normally serves the cached answer and only reads on `?fresh=…` or when
 * nothing has been read yet (first paint after a restart).
 */
export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/agent/usage/:id",
    handler: ({ params, url }) => readWatchedUsage(params.id!, { fresh: freshOf(url) }),
  }),
];
