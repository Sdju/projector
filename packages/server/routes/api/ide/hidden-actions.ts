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
      const validIds = (ids: unknown): ids is string[] =>
        Array.isArray(ids) &&
        ids.length <= 64 &&
        ids.every((id: unknown) => typeof id === "string" && !!id && id.length <= 120) &&
        new Set(ids).size === ids.length;
      const forbiddenScopes = new Set(["__proto__", "constructor", "prototype"]);
      const validScope = (scope: unknown): scope is string =>
        typeof scope === "string" && !!scope && scope.length <= 64 && !forbiddenScopes.has(scope);
      let entries: Array<{ scope: string; ids: string[] }>;
      if (Array.isArray(body.updates)) {
        if (
          !body.updates.length ||
          body.updates.length > 32 ||
          !body.updates.every(
            (item: unknown) =>
              !!item &&
              typeof item === "object" &&
              validScope((item as Record<string, unknown>).scope) &&
              validIds((item as Record<string, unknown>).ids),
          ) ||
          new Set(body.updates.map((item: { scope: string }) => item.scope)).size !==
            body.updates.length
        )
          throw new HttpError(400, "Укажите уникальные scope и ids");
        entries = body.updates;
      } else if (validScope(body.scope) && validIds(body.ids)) {
        entries = [{ scope: body.scope, ids: body.ids }];
      } else {
        throw new HttpError(400, "Укажите scope и ids");
      }
      const order = await orderSection.update((result) => ({
        ...result,
        ...Object.fromEntries(entries.map(({ scope, ids }) => [scope, ids])),
      }));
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
