import { HttpError } from "../../../modules/http/index.ts";
import {
  checkAppUpdate,
  dismissAppUpdate,
  readAppUpdate,
} from "../../../modules/app-update/index.ts";
import { defineRoute } from "../../../modules/api-route/index.ts";
import { asString } from "../../../modules/transport/index.ts";

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/app/update",
    handler: () => readAppUpdate(),
  }),
  defineRoute({
    method: "POST",
    path: "/api/app/update",
    body: true,
    handler: ({ body }) => {
      const action = asString(body.action).trim();
      if (action === "check") return checkAppUpdate();
      if (action === "dismiss") return dismissAppUpdate(asString(body.version).trim() || undefined);
      throw new HttpError(400, "action: check или dismiss");
    },
  }),
];
