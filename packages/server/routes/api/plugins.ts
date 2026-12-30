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
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import {
  discoverProjectPlugins,
  setProjectPluginEnabled,
  setProjectPluginTrust,
} from "../../modules/project-plugins/index.ts";
import { auditProjectTrust } from "../../modules/project-trust/index.ts";
import { asString, json, readBody } from "../../modules/transport/index.ts";

const route = createRouteBuilder({
  access: "read",
  denied: "Плагины доступны только со страницы Projector",
});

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

export const routes = [
  route({
    method: ["GET", "HEAD"],
    path: readmePath,
    handler: async ({ res, method, params }) => {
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
  }),
  route({
    method: ["GET", "HEAD"],
    path: readmeFilePath,
    handler: async ({ res, method, params }) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      const asset = await openPluginReadmeFile(await catalogPlugin(params.key), params["0"] ?? "");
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
  }),
  route({
    method: ["GET", "HEAD"],
    path: assetPath,
    handler: async ({ res, method, params }) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      const plugin = await catalogPlugin(params.key);
      const asset = await openPluginAsset(plugin, params.hash ?? "", params["0"] ?? "");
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
  }),
  route({
    method: "GET",
    path: storagePath,
    handler: async ({ params }) => {
      const name = await storagePackage(params.key);
      const data = await readPluginStorage(name).catch(storageFailure);
      return { data };
    },
  }),
  route({
    method: "PUT",
    path: storagePath,
    access: "write",
    handler: async ({ req, params }) => {
      const name = await storagePackage(params.key);
      const body = await readBody(req, storageBodyLimit);
      if (!("value" in body)) throw new HttpError(400, "Укажите ключ и значение");
      await writePluginStorageValue(name, body.key, body.value).catch(storageFailure);
      return { ok: true };
    },
  }),
  route({
    method: "DELETE",
    path: storagePath,
    access: "write",
    handler: async ({ params, url }) => {
      const name = await storagePackage(params.key);
      const key = url.searchParams.get("key");
      if (!key) throw new HttpError(400, "Укажите ключ");
      await deletePluginStorageValue(name, key).catch(storageFailure);
      return { ok: true };
    },
  }),
  route({
    method: "GET",
    path: settingsPath,
    handler: async ({ params }) => {
      const plugin = await catalogPlugin(params.key);
      if (!plugin) throw new HttpError(404, "Плагин не найден");
      return readPluginSettings(plugin.id, plugin.settings).catch(storageFailure);
    },
  }),
  route({
    method: "PUT",
    path: settingsPath,
    access: "write",
    handler: async ({ req, params }) => {
      const plugin = await catalogPlugin(params.key);
      if (!plugin) throw new HttpError(404, "Плагин не найден");
      const body = await readBody(req, storageBodyLimit);
      try {
        return await writePluginSettings(plugin.id, plugin.settings, {
          values: body.values as Record<string, unknown> | undefined,
          secrets: body.secrets as Record<string, unknown> | undefined,
        });
      } catch (error) {
        if (error instanceof PluginStorageLimitError || error instanceof PluginStoragePathError)
          storageFailure(error);
        throw new HttpError(
          400,
          error instanceof Error ? error.message : "Не удалось сохранить настройки плагина",
        );
      }
    },
  }),
  route({
    method: "GET",
    path: "/api/plugins/preview",
    handler: ({ url }) => previewPluginFromSource(url.searchParams.get("source")),
  }),
  route({
    method: "GET",
    path: "/api/plugins/search",
    handler: async ({ url }) => ({ plugins: await searchPlugins(url.searchParams.get("q")) }),
  }),
  route({
    method: "GET",
    path: "/api/plugins",
    handler: ({ url }) => catalogFor(url.searchParams.get("projectId")?.trim() || undefined),
  }),
  route({
    method: "POST",
    path: "/api/plugins",
    access: "write",
    body: true,
    handler: async ({ body }) => {
      const action = asString(body.action);
      const projectId = asString(body.projectId).trim() || undefined;
      if (projectId) {
        const name = projectPackageName(asString(body.id), projectId);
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
        return catalogFor(projectId);
      }
      if (action === "refresh") return discoverPlugins();
      if (action === "enable") return setPluginEnabled(asString(body.id), true);
      if (action === "disable") return setPluginEnabled(asString(body.id), false);
      if (action === "install") return installPlugin(body.path);
      if (action === "install-source")
        return installPluginFromSource(body.source, { build: body.build === true });
      if (action === "rebuild")
        return rebuildPlugin({ id: asString(body.id), path: asString(body.path) });
      if (action === "update")
        return updatePlugin(asString(body.id), {
          ...(asString(body.source) ? { source: asString(body.source) } : {}),
          ...(typeof body.build === "boolean" ? { build: body.build } : {}),
        });
      if (action === "trust") return trustPlugin(asString(body.id));
      if (action === "remove") return removePlugin(asString(body.id));
      throw new HttpError(400, "Неизвестное действие с плагином");
    },
  }),
];
