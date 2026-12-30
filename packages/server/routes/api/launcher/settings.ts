import { appUrl } from "@ai-projector/core/modules/app-paths/index.ts";

import { startTray } from "../../../modules/window/index.ts";
import {
  preferences,
  saveInterface,
  saveRightPanel,
  shortcuts,
  checkShortcut,
  shortcutStatus,
  favoriteFolderPath,
  createProjectIn,
  projectPath,
  setFavoriteDirectory,
} from "../../../modules/launcher/index.ts";

import { defineRoute } from "../../../modules/api-route/index.ts";
import { asString } from "../../../modules/transport/index.ts";

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/launcher/folders",
    handler: async () => ({ folders: (await preferences()).directories }),
  }),
  defineRoute({
    method: ["POST", "DELETE"],
    path: "/api/launcher/folders",
    body: true,
    handler: async ({ body, method }) => {
      const folder =
        method === "POST" ? await favoriteFolderPath(asString(body.path)) : asString(body.path);
      await setFavoriteDirectory(folder, method === "POST");
      return { folders: (await preferences()).directories };
    },
  }),
  defineRoute({
    method: "POST",
    path: "/api/launcher/folders/create",
    status: 201,
    body: true,
    handler: async ({ body }) => {
      const { project, route } = await createProjectIn(
        await favoriteFolderPath(asString(body.folder)),
        projectPath(asString(body.name)),
      );
      return { project: { id: project.id, name: project.name, path: project.path }, route };
    },
  }),
  defineRoute({
    method: "GET",
    path: "/api/launcher/settings",
    handler: async () => {
      const prefs = await preferences();
      return {
        mode: prefs.mode,
        shortcut: prefs.shortcut,
        rightPanel: prefs.rightPanel,
        hotkey: await shortcutStatus(),
      };
    },
  }),
  defineRoute({
    method: "PUT",
    path: "/api/launcher/settings",
    body: true,
    handler: async ({ body }) => {
      const mode = body.mode === undefined ? undefined : validInterfaceMode(body.mode);
      const shortcut = body.shortcut === undefined ? undefined : asString(body.shortcut);
      if (shortcut !== undefined && !shortcuts.includes(shortcut))
        throw new Error("Неизвестное сочетание клавиш");
      if (body.rightPanel !== undefined && typeof body.rightPanel !== "boolean")
        throw new Error("rightPanel должен быть boolean");
      if (mode === undefined && shortcut === undefined && body.rightPanel === undefined)
        throw new Error("Нечего сохранять");
      if (shortcut !== undefined) await checkShortcut(shortcut);
      if (mode !== undefined) await saveInterface(mode, shortcut);
      else if (shortcut !== undefined) await saveInterface((await preferences()).mode, shortcut);
      if (typeof body.rightPanel === "boolean") await saveRightPanel(body.rightPanel);
      // Update an existing resident process without showing its palette.
      if (shortcut !== undefined) await startTray(appUrl()).catch(() => undefined);
      const prefs = await preferences();
      return {
        mode: prefs.mode,
        shortcut: prefs.shortcut,
        rightPanel: prefs.rightPanel,
        hotkey: await shortcutStatus(),
      };
    },
  }),
];

function validInterfaceMode(value: unknown): "native" | "window" | "browser" {
  const mode = asString(value);
  if (!["native", "window", "browser"].includes(mode))
    throw new Error("Неизвестный режим интерфейса");
  return mode as "native" | "window" | "browser";
}
