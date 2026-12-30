import { appUrl } from "@ai-projector/core/modules/app-paths/index.ts";

import { quitDesktop } from "../../../modules/window/index.ts";

import { defineRoute } from "../../../modules/api-route/index.ts";

export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/app/quit",
    handler: async () => {
      await quitDesktop(appUrl());
      setTimeout(() => process.exit(0), 100).unref();
      return { ok: true };
    },
  }),
];
