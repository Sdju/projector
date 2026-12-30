import { isLocalRequest } from "../../../modules/access/index.ts";
import { HttpError } from "../../../modules/http/index.ts";
import {
  beginChatgptLogin,
  cancelChatgptLogin,
  chatgptPersonalAccess,
  logoutChatgpt,
  pollChatgptLogin,
  setChatgptBackgroundAllowed,
  setChatgptPersonalAccess,
} from "../../../modules/provider-kinds/chatgpt/index.ts";
import { sanitizeProviderId } from "../../../modules/providers/index.ts";
import { defineRoute } from "../../../modules/api-route/index.ts";
import { asString, readBody } from "../../../modules/transport/index.ts";

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/providers/chatgpt/personal-access",
    handler: ({ req }) => (isLocalRequest(req) ? chatgptPersonalAccess() : null),
  }),
  defineRoute({
    method: "PUT",
    path: "/api/providers/chatgpt/personal-access",
    handler: async ({ req }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Подтвердить личный доступ можно только с локальной машины");
      const { channel, allowed, hubUrl, hubDeviceId } = await readBody(req);
      if ((channel !== "lan" && channel !== "hub") || typeof allowed !== "boolean")
        throw new HttpError(400, "Укажите подключение и подтвердите личный доступ");
      const hub = { url: asString(hubUrl), deviceId: asString(hubDeviceId) };
      return setChatgptPersonalAccess(channel, allowed, hub);
    },
  }),
  defineRoute({
    method: "PUT",
    path: "/api/providers/chatgpt/background",
    handler: async ({ req }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Согласие на фоновые запросы доступно только с локальной машины");
      const body = await readBody(req);
      const providerId = asString(body.providerId).trim();
      if (sanitizeProviderId(providerId) !== providerId || typeof body.allowed !== "boolean")
        throw new HttpError(400, "Укажите провайдера и разрешение на фоновые запросы");
      await setChatgptBackgroundAllowed(providerId, body.allowed);
      return { ok: true };
    },
  }),
  defineRoute({
    method: "POST",
    path: "/api/providers/chatgpt/login",
    handler: async ({ req }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Вход ChatGPT доступен только с локальной машины");
      const body = await readBody(req);
      return beginChatgptLogin(asString(body.providerId));
    },
  }),
  defineRoute({
    method: "GET",
    path: "/api/providers/chatgpt/login/:id",
    handler: ({ req, params }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Вход ChatGPT доступен только с локальной машины");
      return pollChatgptLogin(params.id ?? "");
    },
  }),
  defineRoute({
    method: "POST",
    path: "/api/providers/chatgpt/cancel",
    handler: async ({ req }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Вход ChatGPT доступен только с локальной машины");
      const body = await readBody(req);
      if (!cancelChatgptLogin(asString(body.id)))
        throw new HttpError(409, "Вход ChatGPT уже завершён");
      return { ok: true };
    },
  }),
  defineRoute({
    method: "POST",
    path: "/api/providers/chatgpt/logout",
    handler: async ({ req }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Выход ChatGPT доступен только с локальной машины");
      const body = await readBody(req);
      const revoked = await logoutChatgpt(asString(body.providerId));
      return { ok: true, revoked };
    },
  }),
];
