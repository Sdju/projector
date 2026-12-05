import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, onTestFinished, test } from "vite-plus/test";
import { dataDir } from "../../core/modules/app-paths/index.ts";
import { ensureAgentsReady, registerBuiltinAgents } from "../app/agents.ts";
import {
  clearStaticCatalogCache,
  discoverPlugins,
  installPlugin,
  pluginsDirectory,
  removePlugin,
  searchPlugins,
  setBlockedPluginsForTest,
  updatePlugin,
} from "../modules/plugins/index.ts";

const pluginId = "@projector-tests/updatable-plugin";

async function writeFixture(dir, manifest, serverCode) {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "package.json"), JSON.stringify(manifest, null, 2));
  if (serverCode !== undefined) await writeFile(join(dir, "server.cjs"), serverCode);
}

beforeEach(async () => {
  clearStaticCatalogCache();
  await rm(pluginsDirectory(), { recursive: true, force: true });
  await rm(join(dataDir(), "plugins.json"), { force: true });
});

afterEach(async () => {
  clearStaticCatalogCache();
  await removePlugin(pluginId).catch(() => undefined);
});

describe("plugin transactional updates, static catalog and blocklist", () => {
  test("updates with trust carryover when access level does not escalate and prunes old versions", async () => {
    const dir = await mkdtemp(join(tmpdir(), "projector-update-carry-"));
    onTestFinished(() => rm(dir, { recursive: true, force: true }));

    const v1 = join(dir, "v1");
    await writeFixture(
      v1,
      {
        name: pluginId,
        version: "1.0.0",
        projector: {
          apiVersion: 1,
          server: "server.cjs",
          contributes: { http: [{ id: "ping", path: "ping", methods: ["GET"] }] },
        },
      },
      `exports.createPlugin = (api) => { api.http.register({ id: "ping", handle(ctx) { ctx.json(200, { v: 1 }); } }); };`,
    );

    registerBuiltinAgents();
    await ensureAgentsReady();
    const installed = await installPlugin(v1, { trust: true });
    const p1 = installed.plugins.find((item) => item.id === pluginId);
    expect(p1?.status).toBe("enabled");
    expect(p1?.version).toBe("1.0.0");

    // v1.1.0 keeps the exact same access level (server + http): trust carries over automatically.
    const v2 = join(dir, "v2");
    await writeFixture(
      v2,
      {
        name: pluginId,
        version: "1.1.0",
        projector: {
          apiVersion: 1,
          server: "server.cjs",
          contributes: { http: [{ id: "ping", path: "ping", methods: ["GET"] }] },
        },
      },
      `exports.createPlugin = (api) => { api.http.register({ id: "ping", handle(ctx) { ctx.json(200, { v: 2 }); } }); };`,
    );

    const updated = await updatePlugin(pluginId, { source: v2 });
    const p2 = updated.plugins.find((item) => item.id === pluginId);
    expect(p2?.status).toBe("enabled");
    expect(p2?.trusted).toBe(true);
    expect(p2?.version).toBe("1.1.0");
    expect(p2?.hash).not.toBe(p1?.hash);

    // Old 1.0.0 version directory was pruned.
    const versionsOnDisk = await readdir(dirname(p2.path));
    expect(versionsOnDisk).toEqual(["1.1.0"]);

    // v1.2.0 escalates access by adding browser code: trust must NOT carry over.
    const v3 = join(dir, "v3");
    await writeFixture(
      v3,
      {
        name: pluginId,
        version: "1.2.0",
        projector: {
          apiVersion: 1,
          server: "server.cjs",
          browser: "dist/browser.js",
          contributes: { http: [{ id: "ping", path: "ping", methods: ["GET"] }] },
        },
      },
      `exports.createPlugin = (api) => { api.http.register({ id: "ping", handle(ctx) { ctx.json(200, { v: 3 }); } }); };`,
    );
    await mkdir(join(v3, "dist"), { recursive: true });
    await writeFile(
      join(v3, "dist/browser.js"),
      `export default { apiVersion: 1, activate() {} };`,
    );

    const escalated = await updatePlugin(pluginId, { source: v3 });
    const p3 = escalated.plugins.find((item) => item.id === pluginId);
    expect(p3?.version).toBe("1.2.0");
    expect(p3?.trusted).toBe(false);
    expect(p3?.enabled).toBe(false);
  });

  test("rolls back files and state when the updated version fails to activate", async () => {
    const dir = await mkdtemp(join(tmpdir(), "projector-update-rollback-"));
    onTestFinished(() => rm(dir, { recursive: true, force: true }));

    const v1 = join(dir, "v1");
    await writeFixture(
      v1,
      {
        name: pluginId,
        version: "1.0.0",
        projector: {
          apiVersion: 1,
          server: "server.cjs",
          contributes: { http: [{ id: "ping", path: "ping", methods: ["GET"] }] },
        },
      },
      `exports.createPlugin = (api) => { api.http.register({ id: "ping", handle(ctx) { ctx.json(200, { ok: true }); } }); };`,
    );

    registerBuiltinAgents();
    await ensureAgentsReady();
    const installed = await installPlugin(v1, { trust: true });
    const p1 = installed.plugins.find((item) => item.id === pluginId);
    expect(p1?.status).toBe("enabled");

    // Broken v2.0.0 throws during server plugin initialization.
    const broken = join(dir, "v2");
    await writeFixture(
      broken,
      {
        name: pluginId,
        version: "2.0.0",
        projector: {
          apiVersion: 1,
          server: "server.cjs",
          contributes: { http: [{ id: "ping", path: "ping", methods: ["GET"] }] },
        },
      },
      `exports.createPlugin = () => { throw new Error("boom on init"); };`,
    );

    await expect(updatePlugin(pluginId, { source: broken })).rejects.toThrow(/boom on init/);

    const afterRollback = await discoverPlugins();
    const restored = afterRollback.plugins.find((item) => item.id === pluginId);
    expect(restored?.status).toBe("enabled");
    expect(restored?.trusted).toBe(true);
    expect(restored?.version).toBe("1.0.0");
    const versionsOnDisk = await readdir(dirname(restored.path));
    expect(versionsOnDisk).toEqual(["1.0.0"]);
  });

  test("static catalog.json serves search results and blocklist disables compromised versions", async () => {
    const server = createServer((req, res) => {
      if (req.url === "/catalog.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            version: 1,
            plugins: [
              {
                name: "@ai-projector/good-plugin",
                version: "1.0.0",
                description: "Static catalog entry",
                official: true,
                source: "github:Sdju/projector#master:plugins/good",
              },
              {
                name: "@ai-projector/bad-plugin",
                version: "0.9.0",
                description: "Compromised entry",
                official: true,
                source: "github:Sdju/projector#master:plugins/bad",
              },
            ],
            blocked: [{ name: "@ai-projector/bad-plugin", version: "0.9.0", reason: "CVE-test" }],
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const prevCatalogUrl = process.env.PROJECTOR_PLUGIN_CATALOG_URL;
    const prevRegistry = process.env.NPM_CONFIG_REGISTRY;
    const port = server.address().port;
    process.env.PROJECTOR_PLUGIN_CATALOG_URL = `http://127.0.0.1:${port}/catalog.json`;
    process.env.NPM_CONFIG_REGISTRY = `http://127.0.0.1:${port}`;
    onTestFinished(async () => {
      if (prevCatalogUrl === undefined) delete process.env.PROJECTOR_PLUGIN_CATALOG_URL;
      else process.env.PROJECTOR_PLUGIN_CATALOG_URL = prevCatalogUrl;
      if (prevRegistry === undefined) delete process.env.NPM_CONFIG_REGISTRY;
      else process.env.NPM_CONFIG_REGISTRY = prevRegistry;
      await new Promise((resolve) => server.close(resolve));
    });

    const found = await searchPlugins("");
    expect(found.map((item) => item.name)).toEqual(["@ai-projector/good-plugin"]);

    // Blocklist also force-disables an already-installed compromised version and blocks updating to it.
    const dir = await mkdtemp(join(tmpdir(), "projector-blocked-"));
    onTestFinished(() => rm(dir, { recursive: true, force: true }));
    const v1 = join(dir, "v1");
    await writeFixture(
      v1,
      {
        name: pluginId,
        version: "1.0.0",
        projector: {
          apiVersion: 1,
          server: "server.cjs",
          contributes: { http: [{ id: "ping", path: "ping", methods: ["GET"] }] },
        },
      },
      `exports.createPlugin = (api) => { api.http.register({ id: "ping", handle(ctx) { ctx.json(200, { ok: true }); } }); };`,
    );

    registerBuiltinAgents();
    await ensureAgentsReady();
    await installPlugin(v1, { trust: true });

    setBlockedPluginsForTest([{ name: pluginId, version: "1.0.0", reason: "Уязвимость" }]);
    const discovered = await discoverPlugins();
    const blocked = discovered.plugins.find((item) => item.id === pluginId);
    expect(blocked?.enabled).toBe(false);
    expect(blocked?.trusted).toBe(false);
    expect(blocked?.status).toBe("error");
    expect(blocked?.diagnostics.some((d) => /отозвана.*Уязвимость/.test(d.message))).toBe(true);

    setBlockedPluginsForTest([{ name: pluginId, version: "2.0.0", reason: "Опасная версия" }]);
    const v2 = join(dir, "v2");
    await writeFixture(
      v2,
      {
        name: pluginId,
        version: "2.0.0",
        projector: {
          apiVersion: 1,
          server: "server.cjs",
          contributes: { http: [{ id: "ping", path: "ping", methods: ["GET"] }] },
        },
      },
      `exports.createPlugin = (api) => { api.http.register({ id: "ping", handle(ctx) { ctx.json(200, { ok: true }); } }); };`,
    );
    await expect(updatePlugin(pluginId, { source: v2 })).rejects.toThrow(/отозвана/);
  });
});
