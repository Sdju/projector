import { readWatchedUsage } from "../../modules/usage-watch/index.ts";
import { json, type RouteDefinition } from "../../modules/transport/index.ts";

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
export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/agent/usage/:id",
    handler: async ({ res, params, url }) => {
      const id = decodeURIComponent(params.id!);
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, await readWatchedUsage(id, { fresh: freshOf(url) }));
    },
  },
  {
    method: "",
    path: "/api/agent/usage/:id",
    handler: ({ res }) => {
      res.setHeader("Cache-Control", "no-store");
      json(res, 405, { error: "Метод не поддерживается" });
    },
  },
];
