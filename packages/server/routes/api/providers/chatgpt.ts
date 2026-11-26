import { isLocalRequest } from "../../../modules/access/index.ts";
import { HttpError } from "../../../modules/http/index.ts";
import {
  chatgptPersonalAccess,
  setChatgptBackgroundAllowed,
  setChatgptPersonalAccess,
} from "../../../modules/provider-chatgpt/index.ts";
import { sanitizeProviderId } from "../../../modules/providers/index.ts";
import {
  beginChatgptLogin,
  cancelChatgptLogin,
  logoutChatgpt,
  pollChatgptLogin,
} from "../../../modules/provider-chatgpt-login/index.ts";
import {
  asString,
  json,
  readBody,
  type RouteDefinition,
} from "../../../modules/transport/index.ts";

export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/providers/chatgpt/personal-access",
    handler: ({ req, res }) => {
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, isLocalRequest(req) ? chatgptPersonalAccess() : null);
    },
  },
  {
    method: "PUT",
    path: "/api/providers/chatgpt/personal-access",
    handler: async ({ req, res }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Подтвердить личный доступ можно только с локальной машины");
      const { channel, allowed, hubUrl, hubDeviceId } = await readBody(req);
      if ((channel !== "lan" && channel !== "hub") || typeof allowed !== "boolean")
        throw new HttpError(400, "Укажите подключение и подтвердите личный доступ");
      const hub = { url: asString(hubUrl), deviceId: asString(hubDeviceId) };
      json(res, 200, await setChatgptPersonalAccess(channel, allowed, hub));
    },
  },
  {
    method: "PUT",
    path: "/api/providers/chatgpt/background",
    handler: async ({ req, res }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Согласие на фоновые запросы доступно только с локальной машины");
      const body = await readBody(req);
      const providerId = asString(body.providerId).trim();
      if (sanitizeProviderId(providerId) !== providerId || typeof body.allowed !== "boolean")
        throw new HttpError(400, "Укажите провайдера и разрешение на фоновые запросы");
      await setChatgptBackgroundAllowed(providerId, body.allowed);
      json(res, 200, { ok: true });
    },
  },
  {
    method: "POST",
    path: "/api/providers/chatgpt/login",
    handler: async ({ req, res }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Вход ChatGPT доступен только с локальной машины");
      const body = await readBody(req);
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, await beginChatgptLogin(asString(body.providerId)));
    },
  },
  {
    method: "GET",
    path: "/api/providers/chatgpt/login/:id",
    handler: ({ req, res, params }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Вход ChatGPT доступен только с локальной машины");
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, pollChatgptLogin(params.id ?? ""));
    },
  },
  {
    method: "POST",
    path: "/api/providers/chatgpt/cancel",
    handler: async ({ req, res }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Вход ChatGPT доступен только с локальной машины");
      const body = await readBody(req);
      if (!cancelChatgptLogin(asString(body.id)))
        throw new HttpError(409, "Вход ChatGPT уже завершён");
      json(res, 200, { ok: true });
    },
  },
  {
    method: "POST",
    path: "/api/providers/chatgpt/logout",
    handler: async ({ req, res }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Выход ChatGPT доступен только с локальной машины");
      const body = await readBody(req);
      const revoked = await logoutChatgpt(asString(body.providerId));
      json(res, 200, { ok: true, revoked });
    },
  },
];
