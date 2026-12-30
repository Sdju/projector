import { attachSse, updateEventPages } from "../../modules/events/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";

const ids = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((id): id is string => typeof id === "string" && !!id && id.length <= 100)
    : [];

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/events",
    handler: ({ req, res }) => {
      attachSse(req, res);
    },
  }),
  defineRoute({
    method: "POST",
    path: "/api/events/pages",
    body: true,
    handler: ({ body }) => {
      const stream = typeof body.stream === "string" ? body.stream : "";
      return { ok: stream !== "" && updateEventPages(stream, ids(body.add), ids(body.remove)) };
    },
  }),
];
