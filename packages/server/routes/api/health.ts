import { appUrl, readNetworkMode } from "@ai-projector/core/modules/app-paths/index.ts";

import { hasLanPassword, lanUrl } from "../../modules/access/index.ts";
import { readInstalledApp } from "../../modules/app-update/index.ts";

import { defineRoute } from "../../modules/api-route/index.ts";
import { readHotState } from "../../modules/hot-state/index.ts";

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/health",
    handler: () => {
      const mode = readHotState<string>("projectorRuntimeMode");
      const installed = readInstalledApp();
      return {
        ok: true,
        app: "projector",
        pid: process.pid,
        url: appUrl(),
        mode,
        version: installed.version,
        source: installed.source,
        network: { mode: readNetworkMode(), passwordRequired: hasLanPassword(), lanUrl: lanUrl() },
      };
    },
  }),
];
