import { settingsSection } from "../../../modules/settings-store/index.ts";
import { accessAllowed } from "../../../modules/access/index.ts";
import { HttpError } from "../../../modules/http/index.ts";
import { json, readBody, type RouteDefinition } from "../../../modules/transport/index.ts";

const orderSection = settingsSection<Record<string, string[]>>("actionOrder", (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, ids]) => Array.isArray(ids) && ids.every((id: unknown) => typeof id === "string"),
    ),
  );
});

const hiddenSection = settingsSection("hiddenActions", (value) =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [],
);

export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/ide/action-order",
    handler: async ({ req, res }) => {
      if (!accessAllowed(req, false)) throw new HttpError(403, "Доступ запрещён");
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, await orderSection.read());
    },
  },
  {
    method: "PUT",
    path: "/api/ide/action-order",
    handler: async ({ req, res }) => {
      if (!accessAllowed(req, true)) throw new HttpError(403, "Доступ запрещён");
      const body = await readBody(req);
      if (
        typeof body.scope !== "string" ||
        !body.scope ||
        body.scope.length > 64 ||
        !Array.isArray(body.ids) ||
        body.ids.length > 64 ||
        body.ids.some((id: unknown) => typeof id !== "string" || !id || id.length > 120) ||
        new Set(body.ids).size !== body.ids.length
      )
        throw new HttpError(400, "Укажите scope и ids");
      const order = await orderSection.update((result) => {
        return { ...result, [body.scope as string]: body.ids as string[] };
      });
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, order);
    },
  },
  {
    method: "GET",
    path: "/api/ide/hidden-actions",
    handler: async ({ req, res }) => {
      if (!accessAllowed(req, false)) throw new HttpError(403, "Доступ запрещён");
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { hidden: await hiddenSection.read() });
    },
  },
  {
    method: "PUT",
    path: "/api/ide/hidden-actions",
    handler: async ({ req, res }) => {
      if (!accessAllowed(req, true)) throw new HttpError(403, "Доступ запрещён");
      const body = await readBody(req);
      if (
        typeof body.id !== "string" ||
        !body.id ||
        body.id.length > 120 ||
        typeof body.hidden !== "boolean"
      )
        throw new HttpError(400, "Укажите id и hidden");
      const hidden = await hiddenSection.update((current) => {
        const items = new Set(current);
        if (body.hidden) items.add(body.id as string);
        else items.delete(body.id as string);
        return [...items];
      });
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { hidden });
    },
  },
];
