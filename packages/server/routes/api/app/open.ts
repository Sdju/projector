import { appUrl } from "@ai-projector/core/modules/app-paths/index.ts";

import { openLauncher, openRoute, startTray } from "../../../modules/window/index.ts";
import { interfaceMode } from "../../../modules/launcher/index.ts";
import { HttpError } from "../../../modules/http/index.ts";

import { defineRoute } from "../../../modules/api-route/index.ts";
import { notifyLauncherShow } from "../../../modules/events/index.ts";

export const routes = [
  defineRoute({
    method: "POST",
    path: "/api/app/open",
    body: true,
    handler: async ({ body }) => {
      if (body.tray === true) {
        await startTray(appUrl());
        return { ok: true };
      }
      const route = typeof body.route === "string" ? body.route : "";
      if (route) {
        if (!route.startsWith("/") || route.startsWith("//"))
          throw new HttpError(400, "Маршрут должен быть путём внутри Projector");
        const mode = await openRoute(
          appUrl(),
          route,
          body.mode ? interfaceMode(body.mode) : undefined,
        );
        return { ok: true, url: `${appUrl()}${route}`, mode };
      }
      const mode = await openLauncher(
        appUrl(),
        body.mode ? interfaceMode(body.mode) : undefined,
        body.toggle === true,
      );
      if (mode === "window") {
        notifyLauncherShow();
      }
      return { ok: true, url: appUrl(), mode };
    },
  }),
];
