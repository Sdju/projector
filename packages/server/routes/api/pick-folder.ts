import { pickFolder } from "../../modules/folder-picker/index.ts";

import { defineRoute } from "../../modules/api-route/index.ts";

export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/pick-folder",
    handler: async () => {
      const picked = await pickFolder();
      return { path: picked, cancelled: !picked };
    },
  }),
];
