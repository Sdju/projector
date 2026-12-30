import { expandPath } from "../../modules/projects/index.ts";

import { resolveProjectIcon } from "../../modules/projects/index.ts";

import { basename } from "node:path";

import { asString } from "../../modules/transport/index.ts";

import { sendIconFile, sendLetterIcon } from "../../modules/project-presentation/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/preview-icon",
    handler: async ({ res, url }) => {
      const projectPath = expandPath(asString(url.searchParams.get("path")));
      if (!projectPath) throw new Error("Укажите путь");
      const file = await resolveProjectIcon(projectPath, null);
      if (file) sendIconFile(res, file);
      else sendLetterIcon(res, basename(projectPath));
    },
  }),
];
