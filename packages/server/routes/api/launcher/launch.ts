import { launchItem } from "../../../modules/launcher/index.ts";

import { defineRoute } from "../../../modules/api-route/index.ts";
import { asString } from "../../../modules/transport/index.ts";

import type { LaunchActionId } from "@ai-projector/core/modules/launcher/index.ts";

export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/launcher/launch",
    body: true,
    handler: ({ body }) => {
      const action = asString(body.action);
      if (
        action &&
        ![
          "launch",
          "open",
          "run",
          "stop",
          "browser",
          "window",
          "favorite",
          "import",
          "create",
          "folder",
        ].includes(action)
      )
        throw new Error("Неизвестное действие");
      return launchItem(
        asString(body.id),
        (action || undefined) as LaunchActionId | undefined,
        body.inline === true,
        asString(body.arg) || undefined,
      );
    },
  }),
];
