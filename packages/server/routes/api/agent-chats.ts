import {
  archiveLiveChat,
  forgetChat,
  listArchivedChats,
  openArchivedChat,
  readRecentChats,
  removeArchivedChat,
  renameArchivedChat,
} from "../../modules/agent/index.ts";
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { asString } from "../../modules/transport/index.ts";

const route = createRouteBuilder({
  denied: "Изменение доступно только со страницы Projector",
});

/** Past chats of the Projector agent: the live chat is put aside, listed, brought back or dropped. */
export const routes = [
  route({
    method: "GET",
    path: "/api/agent/chats",
    handler: ({ url }) => ({ chats: listArchivedChats(url.searchParams.get("key") ?? "") }),
  }),
  route({
    method: "GET",
    path: "/api/agent/chats/recent",
    handler: ({ url }) => {
      const project = url.searchParams.get("projectId") ?? "";
      const backend = url.searchParams.get("backend") || undefined;
      const roleId = url.searchParams.get("roleId") || undefined;
      const rawLimit = Number(url.searchParams.get("limit"));
      const limit =
        Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 200) : 50;
      return { chats: readRecentChats(project, backend, limit, roleId) };
    },
  }),
  route({
    method: "POST",
    path: "/api/agent/chats/archive",
    access: "write",
    body: true,
    handler: async ({ body }) => ({ id: (await archiveLiveChat(asString(body.key))) ?? null }),
  }),
  route({
    method: "POST",
    path: "/api/agent/chats/open",
    access: "write",
    body: true,
    handler: async ({ body }) => ({
      turns: await openArchivedChat(asString(body.key), asString(body.id)),
    }),
  }),
  route({
    method: "POST",
    path: "/api/agent/chats/update",
    access: "write",
    body: true,
    handler: ({ body }) => {
      renameArchivedChat(asString(body.id), {
        ...(typeof body.title === "string" ? { title: body.title } : {}),
        ...(typeof body.pinned === "boolean" ? { pinned: body.pinned } : {}),
      });
      return { ok: true };
    },
  }),
  route({
    method: "POST",
    path: "/api/agent/chats/delete",
    access: "write",
    body: true,
    handler: ({ body }) => {
      removeArchivedChat(asString(body.id));
      return { ok: true };
    },
  }),
  route({
    method: "POST",
    path: "/api/agent/chats/forget",
    access: "write",
    body: true,
    handler: ({ body }) => ({ ok: forgetChat(asString(body.projectId), asString(body.chat)) }),
  }),
];
