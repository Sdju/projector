import { createServer } from "node:http";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, expect, onTestFinished, test, vi } from "vite-plus/test";
import { dataDir } from "../../core/modules/app-paths/index.ts";
import { os } from "../../core/modules/os/index.ts";
import {
  agentCatalogRevision,
  createRun,
  followUpJob,
  listAgentBackends,
  readAgentHistory,
  readJob,
  resolveAgentBackend,
  runAgent,
  runDirectory,
  startJob,
  stopRun,
  writeAgentHistory,
} from "../modules/agent/index.ts";
import {
  discoverPlugins,
  installPlugin,
  pluginsDirectory,
  removePlugin,
  setPluginEnabled,
  trustPlugin,
} from "../modules/plugins/index.ts";
import { ensureAgentsReady, registerBuiltinAgents, syncPluginAgents } from "../app/agents.ts";
import { handleApi } from "../app/api.ts";
import { acpProgram } from "../modules/agents/acp/acp-programs.ts";

const fixture = fileURLToPath(new URL("fixtures/agent-plugin", import.meta.url));
const pluginId = "@projector-tests/agent-plugin";
const agentId = "fixture-acp";

beforeEach(async () => {
  await rm(pluginsDirectory(), { recursive: true, force: true });
  await rm(join(dataDir(), "plugins.json"), { force: true });
});

async function tempFixture(mutate) {
  const directory = await mkdtemp(join(tmpdir(), "projector-plugin-agent-test-"));
  const source = join(directory, "agent");
  await cp(fixture, source, { recursive: true });
  if (mutate) {
    const path = join(source, "package.json");
    const manifest = JSON.parse(await readFile(path, "utf8"));
    mutate(manifest);
    await writeFile(path, JSON.stringify(manifest, null, 2));
  }
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  return source;
}

function pluginFrom(catalog) {
  return catalog.plugins.find((plugin) => plugin.id === pluginId);
}

async function apiServer() {
  const server = createServer((req, res) => void handleApi(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("install reports an agent plugin as disabled, untrusted and theme-less", async () => {
  const catalog = await installPlugin(await tempFixture());
  const plugin = pluginFrom(catalog);
  expect(plugin).toBeTruthy();
  expect(plugin.status).toBe("disabled");
  expect(plugin.enabled).toBe(false);
  expect(plugin.trusted).toBe(false);
  expect(plugin.agents).toHaveLength(1);
  expect(plugin.agents[0].id).toBe(agentId);
  expect(catalog.availableThemes).toEqual([]);
});

test("an agent plugin cannot be enabled before trust, and trust alone leaves it disabled", async () => {
  await installPlugin(await tempFixture());
  onTestFinished(async () => {
    await setPluginEnabled(pluginId, false).catch(() => undefined);
    await removePlugin(pluginId).catch(() => undefined);
  });
  await expect(setPluginEnabled(pluginId, true)).rejects.toThrow(/доверие/);

  let catalog = await trustPlugin(pluginId);
  let plugin = pluginFrom(catalog);
  expect(plugin.status).toBe("disabled");
  expect(plugin.enabled).toBe(false);
  expect(plugin.trusted).toBe(true);

  catalog = await setPluginEnabled(pluginId, true);
  plugin = pluginFrom(catalog);
  expect(plugin.status).toBe("enabled");
  expect(plugin.enabled).toBe(true);
  expect(plugin.trusted).toBe(true);
});

test("an enabled global declarative agent resolves ${plugin} with spaces in the package root", async () => {
  const source = await tempFixture((manifest) => {
    manifest.projector.contributes.agents[0].args = ["${plugin}/agent.js", "plain arg"];
  });
  const folder = join(pluginsDirectory(), "fixture plugin with spaces");
  await mkdir(pluginsDirectory(), { recursive: true });
  await cp(source, folder, { recursive: true });
  onTestFinished(() => rm(folder, { recursive: true, force: true }));

  registerBuiltinAgents();
  await ensureAgentsReady();
  await trustPlugin(pluginId);
  await setPluginEnabled(pluginId, true);
  await syncPluginAgents();

  expect(acpProgram(agentId).args).toEqual([resolve(folder) + "/agent.js", "plain arg"]);
});

test("enabled plugin agents join the live registry and disappear on disable", async () => {
  await installPlugin(await tempFixture());
  onTestFinished(async () => {
    await removePlugin(pluginId).catch(() => undefined);
  });
  await trustPlugin(pluginId);
  await setPluginEnabled(pluginId, true);

  registerBuiltinAgents();
  // The composition starts discovery in the background; wait for it before asserting.
  await ensureAgentsReady();
  const revision = agentCatalogRevision();
  await syncPluginAgents();
  expect(agentCatalogRevision()).toBe(revision);

  expect(listAgentBackends().some((backend) => backend.id === agentId)).toBe(true);
  expect(resolveAgentBackend(agentId)).toBe(agentId);

  await setPluginEnabled(pluginId, false);
  expect(listAgentBackends().some((backend) => backend.id === agentId)).toBe(false);
  expect(() => resolveAgentBackend(agentId)).toThrow(/Неизвестный агент/);
});

test.each(["disable", "remove"])(
  "%s drains hosted chats and jobs before returning",
  {
    skip: process.platform === "win32",
    timeout: 30000,
  },
  async (action) => {
    const source = await tempFixture((manifest) => {
      manifest.projector.server = "server.cjs";
    });
    await writeFile(
      join(source, "server.cjs"),
      `
    const fs = require("node:fs");
    const path = require("node:path");
    exports.createAgents = (api) => [{
      id: ${JSON.stringify(agentId)}, label: "Fixture", capabilities: { hosted: true },
      async run(options) {
        if (options.run) return api.host.runHosted(options, options.run, ${JSON.stringify(agentId)});
        options.emit("text", { text: "partial answer" });
        const timer = setInterval(() => {}, 100);
        fs.writeFileSync(path.join(options.cwd, options.message + ".pid"), String(process.pid));
        await new Promise(resolve => options.abort.addEventListener("abort", resolve, { once: true }));
        clearInterval(timer);
        fs.writeFileSync(path.join(options.cwd, options.message + ".stopped"), "clean");
      }
    }];
  `,
    );
    registerBuiltinAgents();
    await ensureAgentsReady();
    await installPlugin(source, { trust: true });
    onTestFinished(() => removePlugin(pluginId).catch(() => undefined));
    const projectId = "hosted-plugin-project";
    const cwd = join(source, "..");
    const chat = `${agentId}:${projectId}:saved`;
    await writeAgentHistory(chat, [{ id: "u", role: "user", text: "saved", at: 1, tools: [] }], {
      project: projectId,
      backend: agentId,
    });
    const record = { backend: agentId, chat, projectId, cwd, message: "chat", history: [] };
    const run = await createRun(record);
    onTestFinished(() => stopRun(run));
    const answer = runAgent({ ...record, run: { id: run, attach: false }, emit() {} });
    const job = await startJob({ backend: agentId, task: "job", projectId, cwd });
    const running = await vi.waitFor(
      async () => {
        const found = await readJob(job.id);
        expect(found.job.status).toBe("running");
        const files = [join(cwd, "chat.pid"), join(cwd, "job.pid")];
        const runners = await Promise.all(
          files.map(async (file) => Number(await readFile(file, "utf8"))),
        );
        const hosts = await Promise.all(
          [run, found.job.runId].map(
            async (id) =>
              JSON.parse(await readFile(join(runDirectory(id), "process.json"), "utf8")).pid,
          ),
        );
        return [...runners, ...hosts];
      },
      { timeout: 8000 },
    );

    if (action === "disable") await setPluginEnabled(pluginId, false);
    else await removePlugin(pluginId);
    await answer;

    for (const pid of running) expect(await os.processes.identity(pid)).toBeNull();
    for (const name of ["chat", "job"])
      expect(await readFile(join(cwd, name + ".stopped"), "utf8")).toBe("clean");
    const stopped = await readJob(job.id);
    expect(stopped.job).toMatchObject({
      backend: agentId,
      status: "stopped",
      result: "partial answer",
    });
    await expect(followUpJob(job.id, "follow up")).rejects.toThrow(/Агент недоступен/);
    expect(await readJob(job.id)).toEqual(stopped);
    expect(await readAgentHistory(chat)).toMatchObject([{ text: "saved" }]);

    if (action === "disable") await setPluginEnabled(pluginId, true);
    else await installPlugin(source, { trust: true });
    expect(resolveAgentBackend(agentId)).toBe(agentId);
    expect(await readAgentHistory(chat)).toMatchObject([{ text: "saved" }]);
  },
);

test(
  "hosted rejoin replays live plugin answer and drains cleanly on disable",
  {
    skip: process.platform === "win32",
    timeout: 30000,
  },
  async () => {
    const source = await tempFixture((manifest) => {
      manifest.projector.server = "server.cjs";
    });
    await writeFile(
      join(source, "server.cjs"),
      `
    const fs = require("node:fs");
    const path = require("node:path");
    exports.createAgents = (api) => [{
      id: ${JSON.stringify(agentId)}, label: "Fixture", capabilities: { hosted: true },
      async run(options) {
        if (options.run) return api.host.runHosted(options, options.run, ${JSON.stringify(agentId)});
        options.emit("text", { text: "before-rejoin" });
        fs.writeFileSync(path.join(options.cwd, "rejoin.ready"), String(process.pid));
        const timer = setInterval(() => {
          if (fs.existsSync(path.join(options.cwd, "rejoin.emit"))) {
            options.emit("text", { text: "after-rejoin" });
            clearInterval(timer);
          }
        }, 25);
        await new Promise(resolve => options.abort.addEventListener("abort", resolve, { once: true }));
        clearInterval(timer);
        fs.writeFileSync(path.join(options.cwd, "rejoin.stopped"), "clean");
      }
    }];
  `,
    );
    registerBuiltinAgents();
    await ensureAgentsReady();
    await installPlugin(source, { trust: true });
    onTestFinished(() => removePlugin(pluginId).catch(() => undefined));

    const projectId = "hosted-rejoin-project";
    const cwd = join(source, "..");
    const record = {
      backend: agentId,
      chat: `${agentId}:${projectId}:rejoin`,
      projectId,
      cwd,
      message: "rejoin-test",
      history: [],
    };
    const run = await createRun(record);
    onTestFinished(() => stopRun(run));

    const initialEvents = [];
    const answer = runAgent({
      ...record,
      run: { id: run, attach: false },
      emit(event, data) {
        initialEvents.push({ event, data });
      },
    });

    const runnerPid = await vi.waitFor(
      async () => Number(await readFile(join(cwd, "rejoin.ready"), "utf8")),
      { timeout: 8000 },
    );

    // Rejoin the live hosted run as a second listener (simulating reconnect / server reload).
    const rejoinedEvents = [];
    const rejoined = runAgent({
      ...record,
      run: { id: run, attach: true },
      emit(event, data) {
        rejoinedEvents.push({ event, data });
      },
    });

    await vi.waitFor(
      () => {
        expect(
          rejoinedEvents.some(
            (item) => item.event === "text" && item.data?.text === "before-rejoin",
          ),
        ).toBe(true);
      },
      { timeout: 5000 },
    );

    await writeFile(join(cwd, "rejoin.emit"), "go");
    await vi.waitFor(
      () => {
        expect(
          rejoinedEvents.some(
            (item) => item.event === "text" && item.data?.text === "after-rejoin",
          ),
        ).toBe(true);
      },
      { timeout: 5000 },
    );

    await setPluginEnabled(pluginId, false);
    await Promise.all([answer, rejoined]);

    expect(await os.processes.identity(runnerPid)).toBeNull();
    expect(await readFile(join(cwd, "rejoin.stopped"), "utf8")).toBe("clean");
    expect(initialEvents.some((item) => item.event === "text")).toBe(true);
  },
);

test("changed agent plugin content invalidates trust and keeps the plugin from enabling", async () => {
  await installPlugin(await tempFixture());
  onTestFinished(() => removePlugin(pluginId).catch(() => undefined));
  await trustPlugin(pluginId);
  let catalog = await setPluginEnabled(pluginId, true);
  const installed = pluginFrom(catalog);
  expect(installed.status).toBe("enabled");

  const manifestPath = join(installed.path, "package.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.description = "Изменённое содержимое";
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  catalog = await discoverPlugins();
  const plugin = pluginFrom(catalog);
  expect(plugin.status).toBe("error");
  expect(plugin.trusted).toBe(false);
  expect(plugin.diagnostics.some((item) => /изменилось/.test(item.message))).toBe(true);
  await expect(setPluginEnabled(pluginId, true)).rejects.toThrow(/ошибки/);
});

test("removal deletes the managed installation and its saved state", async () => {
  const catalog = await installPlugin(await tempFixture());
  const installed = pluginFrom(catalog);

  const removed = await removePlugin(pluginId);
  const plugin = pluginFrom(removed);
  expect(plugin === undefined || plugin.status === "missing").toBe(true);
  await expect(readFile(join(installed.path, "package.json"), "utf8")).rejects.toThrow();

  const state = JSON.parse(await readFile(join(dataDir(), "plugins.json"), "utf8"));
  expect(state.plugins[pluginId]).toBeUndefined();
});

test("an agent id that is already taken is reported and built-ins survive", async () => {
  await installPlugin(
    await tempFixture((manifest) => {
      manifest.projector.contributes.agents[0].id = "projector";
    }),
  );
  onTestFinished(async () => {
    await setPluginEnabled(pluginId, false).catch(() => undefined);
    await removePlugin(pluginId).catch(() => undefined);
  });
  await trustPlugin(pluginId);

  registerBuiltinAgents();
  await ensureAgentsReady();

  const catalog = await setPluginEnabled(pluginId, true);
  const plugin = pluginFrom(catalog);
  expect(plugin.status).toBe("error");
  expect(plugin.diagnostics.some((item) => /занят/.test(item.message))).toBe(true);
  expect(listAgentBackends().some((backend) => backend.id === "projector" && backend.builtin)).toBe(
    true,
  );
});

test("the plugins API trusts and removes an installed agent plugin", async () => {
  const base = await apiServer();
  const request = (action, extra = {}) =>
    fetch(`${base}/api/plugins`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ action, ...extra }),
    });

  expect((await request("trust", { id: pluginId })).status).toBe(400);
  expect((await request("trust", { id: "@projector-tests/never-installed" })).status).toBe(400);

  const installed = await request("install", { path: await tempFixture() });
  expect(installed.status).toBe(200);

  const trusted = await request("trust", { id: pluginId });
  expect(trusted.status).toBe(200);
  const trustedCatalog = await trusted.json();
  const trustedPlugin = pluginFrom(trustedCatalog);
  expect(trustedPlugin.trusted).toBe(true);
  expect(trustedPlugin.enabled).toBe(false);

  const removed = await request("remove", { id: pluginId });
  expect(removed.status).toBe(200);
  const removedCatalog = await removed.json();
  expect(pluginFrom(removedCatalog)).toBeUndefined();
  expect(
    JSON.parse(await readFile(join(dataDir(), "plugins.json"), "utf8")).plugins[pluginId],
  ).toBe(undefined);
});
