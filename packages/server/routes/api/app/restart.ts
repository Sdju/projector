import { appUrl } from "@ai-projector/core/modules/app-paths/index.ts";

import { HttpError } from "../../../modules/http/index.ts";
import { restartProjector } from "../../../modules/restart/index.ts";

import { isLocalRequest } from "../../../modules/access/index.ts";

import { defineRoute } from "../../../modules/api-route/index.ts";

export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/app/restart",
    handler: async ({ req }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Перезапуск доступен только с локальной машины");
      await restartProjector(appUrl());
      setTimeout(() => process.exit(0), 100).unref();
      return { ok: true };
    },
  }),
];
