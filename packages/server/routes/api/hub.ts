import { isLocalRequest } from "../../modules/access/index.ts";
import {
  configureHub,
  hubPresence,
  hubStatus,
  requestHubLoginLink,
} from "../../modules/hub/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";
import { readBody } from "../../modules/transport/index.ts";

export const routes = [
  defineRoute({
    // Hub serves the same path to pages outside this machine. Locally the connector answers
    // from its last snapshot, so a page on this machine can list the other devices too.
    method: "GET",
    path: "/api/hub/devices",
    access: "read",
    denied: "Доступно только со страницы Projector",
    handler: ({ req }) => {
      const { enabled, online, url, deviceId, error, relay } = hubStatus();
      return {
        enabled,
        online,
        url,
        deviceId,
        error,
        local: true,
        relay: isLocalRequest(req) && relay,
        ...hubPresence(),
      };
    },
  }),
  defineRoute({
    method: "GET",
    path: "/api/hub",
    handler: ({ req }) => {
      if (!isLocalRequest(req)) throw new HttpError(403, "Настройки Hub доступны только локально");
      return hubStatus();
    },
  }),
  defineRoute({
    method: "PUT",
    path: "/api/hub",
    handler: async ({ req }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Подключение Hub доступно только локально");
      configureHub(await readBody(req));
      return hubStatus();
    },
  }),
  defineRoute({
    method: "POST",
    path: "/api/hub/login-link",
    handler: ({ req }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Ссылка входа Hub доступна только локально");
      return requestHubLoginLink();
    },
  }),
];
