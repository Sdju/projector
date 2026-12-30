import { DEVICE_BROWSER_CONTEXT } from "@ai-projector/core/modules/browser/index.ts";
import { handleProxyApi, proxyKey } from "../../modules/browser/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";
import { isHubRequest } from "../../modules/access/index.ts";

/**
 * Ключ origin прокси псевдобраузера. Его получает только страница Projector (проверка Origin):
 * по нему строятся адреса `*.proxy.localhost`, а чужие страницы их угадать не могут.
 */
export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/browser/session",
    access: "read",
    denied: "Ключ доступен только странице Projector",
    handler: ({ req }) => {
      const isolatedOrigin =
        isHubRequest(req) && req.headers[DEVICE_BROWSER_CONTEXT] === "supported";
      return { key: proxyKey(), isolatedOrigin };
    },
  }),
  defineRoute({
    method: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    path: "/api/browser/proxy/**",
    handler: ({ req, res }) => handleProxyApi(req, res),
  }),
];
