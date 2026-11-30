import { HttpError } from "../../modules/http/index.ts";
import { DEVICE_BROWSER_CONTEXT } from "@ai-projector/core/modules/browser/index.ts";
import { handleProxyApi, proxyKey } from "../../modules/browser/index.ts";
import { json, type RouteDefinition } from "../../modules/transport/index.ts";
import { accessAllowed, isHubRequest } from "../../modules/access/index.ts";

/**
 * Ключ origin прокси псевдобраузера. Его получает только страница Projector (проверка Origin):
 * по нему строятся адреса `*.proxy.localhost`, а чужие страницы их угадать не могут.
 */
export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/browser/session",
    handler: ({ req, res }) => {
      // Read-only: a same-origin GET carries no Origin, so only a foreign one is rejected.
      if (!accessAllowed(req, false))
        throw new HttpError(403, "Ключ доступен только странице Projector");
      res.setHeader("Cache-Control", "no-store");
      const isolatedOrigin =
        isHubRequest(req) && req.headers[DEVICE_BROWSER_CONTEXT] === "supported";
      json(res, 200, { key: proxyKey(), isolatedOrigin });
    },
  },
  {
    method: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    path: "/api/browser/proxy/**",
    handler: ({ req, res }) => handleProxyApi(req, res),
  },
  {
    method: "",
    path: "/api/browser/session",
    handler: () => {
      throw new HttpError(405, "Допустим только GET");
    },
  },
];
