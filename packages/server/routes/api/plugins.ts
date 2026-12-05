import { pipeline } from "node:stream/promises";
import {
  PluginStorageLimitError,
  PluginStoragePathError,
  deletePluginStorageValue,
  discoverPlugins,
  installPlugin,
  installPluginFromSource,
  openPluginAsset,
  openPluginReadmeFile,
  pluginPackageExists,
  previewPluginFromSource,
  readPluginReadme,
  readPluginSettings,
  readPluginStorage,
  rebuildPlugin,
  removePlugin,
  searchPlugins,
  setPluginEnabled,
  trustPlugin,
  updatePlugin,
  writePluginSettings,
  writePluginStorageValue,
} from "../../modules/plugins/index.ts";
import {
  parseProjectPluginId,
  pluginPackageName,
  pluginStorageMaxBytes,
} from "@ai-projector/core/modules/plugins/index.ts";
import { accessAllowed } from "../../modules/access/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import {
  discoverProjectPlugins,
  setProjectPluginEnabled,
  setProjectPluginTrust,
} from "../../modules/project-plugins/index.ts";
import { auditProjectTrust } from "../../modules/project-trust/index.ts";
import { asString, json, readBody, type RouteDefinition } from "../../modules/transport/index.ts";

const assetPath = "/api/plugins/assets/:key/:hash/**";
const storagePath = "/api/plugins/:key/storage";
const settingsPath = "/api/plugins/:key/settings";
const readmePath = "/api/plugins/:key/readme";
const readmeFilePath = "/api/plugins/:key/readme/**";
/** The envelope around one value is small; the quota itself is checked after serialization. */
const storageBodyLimit = pluginStorageMaxBytes + 64_000;

/** The key in the URL is base64url of the package name; data never accepts a raw path. */
async function storagePackage(key: string | undefined): Promise<string> {
  const name = pluginPackageName(key ?? "");
  if (!name) throw new HttpError(404, "Плагин не найден");
  const project = parseProjectPluginId(name);
  if (project) {
    const catalog = await discoverProjectPlugins(project.projectId, { applyCode: false });
    if (!catalog.plugins.some((item) => item.id === name))
      throw new HttpError(404, "Плагин проекта не найден");
    return name;
  }
  if (!(await pluginPackageExists(name))) throw new HttpError(404, "Плагин не найден");
  return name;
}

async function catalogPlugin(key: string | undefined) {
  const name = pluginPackageName(key ?? "");
  if (!name) return undefined;
  const project = parseProjectPluginId(name);
  if (project) {
    const catalog = await discoverProjectPlugins(project.projectId, { applyCode: false });
    return catalog.plugins.find((item) => item.id === name);
  }
  const catalog = await discoverPlugins();
  return catalog.plugins.find((item) => item.id === name);
}

/** The user catalog plus one project's packages; project entries carry their own scoped ids. */
async function catalogFor(projectId?: string) {
  const catalog = await discoverPlugins();
  if (!projectId) return catalog;
  const project = await discoverProjectPlugins(projectId);
  if (project.plugins.some((item) => item.status === "error" || (item.enabled && !item.trusted)))
    void auditProjectTrust(projectId);
  return { ...catalog, plugins: [...catalog.plugins, ...project.plugins] };
}

function projectPackageName(value: string, projectId: string): string {
  const parsed = parseProjectPluginId(value);
  if (!parsed) return value;
  if (parsed.projectId !== projectId)
    throw new HttpError(400, "Плагин принадлежит другому проекту");
  return parsed.packageName;
}

function storageFailure(error: unknown): never {
  if (error instanceof PluginStorageLimitError) throw new HttpError(413, error.message);
  if (error instanceof PluginStoragePathError) throw new HttpError(409, error.message);
  throw error;
}

function methodNotAllowed(path: string, error = "Метод не поддерживается"): RouteDefinition {
  return {
    method: "",
    path,
    handler: ({ req, res }) => {
      if (!accessAllowed(req, false))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      json(res, 405, { error });
    },
  };
}

export const routes: RouteDefinition[] = [
  {
    method: ["GET", "HEAD"],
    path: readmePath,
    handler: async ({ req, res, method, params }) => {
      if (!accessAllowed(req, false))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      const markdown = await readPluginReadme(await catalogPlugin(params.key));
      if (markdown === null) {
        json(res, 404, { error: "README недоступен" });
        return;
      }
      const body = Buffer.from(markdown, "utf8");
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader("Content-Length", body.byteLength);
      if (method === "HEAD") {
        res.end();
        return;
      }
      res.end(body);
    },
  },
  {
    method: ["GET", "HEAD"],
    path: readmeFilePath,
    handler: async ({ req, res, method, params }) => {
      if (!accessAllowed(req, false))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      let relative: string;
      try {
        relative = (params["0"] ?? "").split("/").map(decodeURIComponent).join("/");
      } catch {
        throw new HttpError(400, "Некорректный путь README");
      }
      const asset = await openPluginReadmeFile(await catalogPlugin(params.key), relative);
      if (!asset) {
        json(res, 404, { error: "Файл README недоступен" });
        return;
      }
      res.setHeader("Content-Type", asset.type);
      res.setHeader("Content-Length", asset.size);
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      if (method === "HEAD") {
        asset.stream.destroy();
        res.end();
        return;
      }
      await pipeline(asset.stream, res).catch(() => res.destroy());
    },
  },
  methodNotAllowed(readmePath, "Допустим только GET"),
  methodNotAllowed(readmeFilePath, "Допустим только GET"),
  {
    method: ["GET", "HEAD"],
    path: assetPath,
    handler: async ({ req, res, method, params }) => {
      if (!accessAllowed(req, false))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      let relative: string;
      try {
        relative = (params["0"] ?? "").split("/").map(decodeURIComponent).join("/");
      } catch {
        throw new HttpError(400, "Некорректный путь ассета");
      }
      const plugin = await catalogPlugin(params.key);
      const asset = await openPluginAsset(plugin, params.hash ?? "", relative);
      if (!asset) {
        json(res, 404, { error: "Ассет плагина недоступен" });
        return;
      }
      res.setHeader("Content-Type", asset.type);
      res.setHeader("Content-Length", asset.size);
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      if (method === "HEAD") {
        asset.stream.destroy();
        res.end();
        return;
      }
      await pipeline(asset.stream, res).catch(() => res.destroy());
    },
  },
  methodNotAllowed(assetPath, "Допустим только GET"),
  {
    method: "GET",
    path: storagePath,
    handler: async ({ req, res, params }) => {
      if (!accessAllowed(req, false))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      const name = await storagePackage(params.key);
      const data = await readPluginStorage(name).catch(storageFailure);
      json(res, 200, { data });
    },
  },
  {
    method: "PUT",
    path: storagePath,
    handler: async ({ req, res, params }) => {
      if (!accessAllowed(req, true))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      const name = await storagePackage(params.key);
      const body = await readBody(req, storageBodyLimit);
      if (!("value" in body)) throw new HttpError(400, "Укажите ключ и значение");
      await writePluginStorageValue(name, body.key, body.value).catch(storageFailure);
      json(res, 200, { ok: true });
    },
  },
  {
    method: "DELETE",
    path: storagePath,
    handler: async ({ req, res, params, url }) => {
      if (!accessAllowed(req, true))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      const name = await storagePackage(params.key);
      const key = url.searchParams.get("key");
      if (!key) throw new HttpError(400, "Укажите ключ");
      await deletePluginStorageValue(name, key).catch(storageFailure);
      json(res, 200, { ok: true });
    },
  },
  methodNotAllowed(storagePath),
  {
    method: "GET",
    path: settingsPath,
    handler: async ({ req, res, params }) => {
      if (!accessAllowed(req, false))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      const plugin = await catalogPlugin(params.key);
      if (!plugin) throw new HttpError(404, "Плагин не найден");
      const state = await readPluginSettings(plugin.id, plugin.settings).catch(storageFailure);
      json(res, 200, state);
    },
  },
  {
    method: "PUT",
    path: settingsPath,
    handler: async ({ req, res, params }) => {
      if (!accessAllowed(req, true))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      const plugin = await catalogPlugin(params.key);
      if (!plugin) throw new HttpError(404, "Плагин не найден");
      const body = await readBody(req, storageBodyLimit);
      try {
        const state = await writePluginSettings(plugin.id, plugin.settings, {
          values: body.values as Record<string, unknown> | undefined,
          secrets: body.secrets as Record<string, unknown> | undefined,
        });
        json(res, 200, state);
      } catch (error) {
        if (error instanceof PluginStorageLimitError || error instanceof PluginStoragePathError)
          storageFailure(error);
        throw new HttpError(
          400,
          error instanceof Error ? error.message : "Не удалось сохранить настройки плагина",
        );
      }
    },
  },
  methodNotAllowed(settingsPath),
  {
    method: "GET",
    path: "/api/plugins/preview",
    handler: async ({ req, res, url }) => {
      if (!accessAllowed(req, false))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, await previewPluginFromSource(url.searchParams.get("source")));
    },
  },
  {
    method: "GET",
    path: "/api/plugins/search",
    handler: async ({ req, res, url }) => {
      if (!accessAllowed(req, false))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      json(res, 200, { plugins: await searchPlugins(url.searchParams.get("q")) });
    },
  },
  {
    method: "GET",
    path: "/api/plugins",
    handler: async ({ req, res, url }) => {
      if (!accessAllowed(req, false))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      const projectId = url.searchParams.get("projectId")?.trim() || undefined;
      json(res, 200, await catalogFor(projectId));
    },
  },
  {
    method: "POST",
    path: "/api/plugins",
    handler: async ({ req, res }) => {
      if (!accessAllowed(req, true))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      const body = await readBody(req);
      const action = asString(body.action);
      const projectId = asString(body.projectId).trim() || undefined;
      if (projectId) {
        const name = projectPackageName(asString(body.id), projectId);
        try {
          if (action === "trust") {
            await setProjectPluginTrust(projectId, name, true);
            void auditProjectTrust(projectId);
          } else if (action === "untrust") {
            await setProjectPluginTrust(projectId, name, false);
            void auditProjectTrust(projectId);
          } else if (action === "enable") {
            await setProjectPluginEnabled(projectId, name, true);
          } else if (action === "disable") {
            await setProjectPluginEnabled(projectId, name, false);
          } else if (action !== "refresh") {
            throw new HttpError(
              400,
              "Проектные плагины лежат в .projector/plugins: установка и удаление выполняются в проекте",
            );
          }
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw new HttpError(400, error instanceof Error ? error.message : "Ошибка плагина");
        }
        json(res, 200, await catalogFor(projectId));
        return;
      }
      if (action === "refresh") json(res, 200, await discoverPlugins());
      else if (action === "enable") json(res, 200, await setPluginEnabled(asString(body.id), true));
      else if (action === "disable")
        json(res, 200, await setPluginEnabled(asString(body.id), false));
      else if (action === "install") json(res, 200, await installPlugin(body.path));
      else if (action === "install-source")
        json(res, 200, await installPluginFromSource(body.source, { build: body.build === true }));
      else if (action === "rebuild")
        json(res, 200, await rebuildPlugin({ id: asString(body.id), path: asString(body.path) }));
      else if (action === "update")
        json(
          res,
          200,
          await updatePlugin(asString(body.id), {
            ...(asString(body.source) ? { source: asString(body.source) } : {}),
            ...(typeof body.build === "boolean" ? { build: body.build } : {}),
          }),
        );
      else if (action === "trust") json(res, 200, await trustPlugin(asString(body.id)));
      else if (action === "remove") json(res, 200, await removePlugin(asString(body.id)));
      else throw new HttpError(400, "Неизвестное действие с плагином");
    },
  },
  {
    method: "",
    path: "/api/plugins",
    handler: ({ req, res }) => {
      if (!accessAllowed(req, false))
        throw new HttpError(403, "Плагины доступны только со страницы Projector");
      res.setHeader("Cache-Control", "no-store");
      json(res, 405, { error: "Метод не поддерживается" });
    },
  },
];
