import { hidePalette } from "../../../modules/window/index.ts";

import { defineRoute } from "../../../modules/api-route/index.ts";

export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/app/hide",
    handler: async () => {
      await hidePalette();
      return { ok: true };
    },
  }),
];
