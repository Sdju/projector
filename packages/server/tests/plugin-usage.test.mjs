import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { dataDir } from "../../core/modules/app-paths/index.ts";
import { ensureAgentsReady, registerBuiltinAgents, syncPluginAgents } from "../app/agents.ts";
import {
  installPlugin,
  pluginsDirectory,
  setPluginEnabled,
  trustPlugin,
} from "../modules/plugins/index.ts";
import {
  clearProviderUsageCache,
  normalizeUsage,
  providerUsage,
  providerUsageKinds,
  saveProviders,
  useProviderVault,
} from "../modules/providers/index.ts";
import { createVault } from "../modules/secrets/index.ts";

const pluginId = "@projector-tests/usage-plugin";
const kind = "fixtureusage";

let directory;
const previous = {
  data: process.env.XDG_DATA_HOME,
  openaiUrl: process.env.OPENAI_URL,
  openaiKey: process.env.OPENAI_API_KEY,
};

function fakeKeyring() {
  const items = new Map();
  return {
    items,
    available: async () => true,
    get: async (key) => items.get(key.account),
    set: async (key, _label, value) => void items.set(key.account, value),
    delete: async (key) => void items.delete(key.account),
  };
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "projector-plugin-usage-"));
  process.env.XDG_DATA_HOME = directory;
  delete process.env.OPENAI_URL;
  delete process.env.OPENAI_API_KEY;
  useProviderVault(createVault(fakeKeyring(), () => undefined));
  await rm(pluginsDirectory(), { recursive: true, force: true });
  await rm(join(dataDir(), "plugins.json"), { force: true });
  clearProviderUsageCache();
});

afterAll(async () => {
  clearProviderUsageCache();
  await rm(directory, { recursive: true, force: true });
  for (const [key, value] of [
    ["XDG_DATA_HOME", previous.data],
    ["OPENAI_URL", previous.openaiUrl],
    ["OPENAI_API_KEY", previous.openaiKey],
  ]) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("normalizeUsage sanitizes fields, clamps percentages and rejects malformed payloads", () => {
  expect(normalizeUsage(null)).toMatchObject({
    status: "unavailable",
    quotas: [],
    spend: null,
  });

  const normalized = normalizeUsage({
    status: "ready",
    period: { from: "2026-12-01", to: "2026-12-31" },
    currency: " USD ",
    spend: "12.50",
    plan: "Pro",
    credits: { total: 100, remaining: 40 },
    quotas: [
      { modelId: "m1", remaining: "40", total: "100", unit: "%", percent: 150, status: "ok" },
      { modelId: "m2", remaining: null, total: null, unit: "%", percent: -10, status: null },
      { modelId: "", remaining: "1", total: "2", unit: "%", percent: 50, status: null },
    ],
    message: "  active  ",
    extraField: "ignored",
  });
  expect(normalized).toMatchObject({
    status: "ready",
    period: { from: "2026-12-01", to: "2026-12-31" },
    currency: "USD",
    spend: "12.50",
    plan: "Pro",
    credits: { total: 100, remaining: 40 },
    message: "active",
    quotas: [
      { modelId: "m1", remaining: "40", total: "100", unit: "%", percent: 100, status: "ok" },
      { modelId: "m2", remaining: null, total: null, unit: "%", percent: 0, status: null },
    ],
    windows: [],
  });
  expect("extraField" in normalized).toBe(false);

  const withWindows = normalizeUsage({
    status: "ready",
    windows: [
      {
        name: "rolling",
        label: "5 часов",
        usedPercent: 30,
        resetsAt: 1_700_000_000,
        limited: false,
      },
      { name: "bad", label: "x", usedPercent: "nope" },
    ],
  });
  expect(withWindows.windows).toEqual([
    {
      name: "rolling",
      label: "5 часов",
      usedPercent: 30,
      resetsAt: 1_700_000_000,
      limited: false,
    },
  ]);
});

test("a usage-only server plugin registers its kind, caches readings and cleans up on disable", async () => {
  const source = join(directory, "usage-plugin");
  await mkdir(source, { recursive: true });
  await writeFile(
    join(source, "package.json"),
    JSON.stringify(
      {
        name: pluginId,
        version: "0.1.0",
        projector: {
          apiVersion: 1,
          server: "server.cjs",
          contributes: {
            usage: [
              {
                kind,
                title: "Fixture Usage",
                description: "Reads fixture quotas",
                url: "https://usage.fixture.test/v1",
                model: "fixture-usage-model",
              },
            ],
          },
        },
      },
      null,
      2,
    ),
  );
  await writeFile(
    join(source, "server.cjs"),
    `let calls = 0;
exports.createPlugin = (api) => {
  api.providers.registerUsageResolver({
    kind: ${JSON.stringify(kind)},
    read(ctx) {
      calls += 1;
      if (ctx.apiKey === "sk-fail") throw new Error("upstream down");
      return {
        status: "ready",
        period: { from: "2026-12-01", to: "2026-12-31" },
        currency: "USD",
        spend: String(calls * 1.25),
        quotas: [
          { modelId: "5h-window", remaining: "75", total: "100", unit: "%", percent: 75, status: "ok" },
        ],
        plan: "Starter",
        credits: { total: 100, remaining: 75 },
        checkedAt: Date.now(),
        message: "call-" + calls,
      };
    },
  });
};
`,
  );

  await installPlugin(source);
  await trustPlugin(pluginId);
  await setPluginEnabled(pluginId, true);

  registerBuiltinAgents();
  await ensureAgentsReady();
  await syncPluginAgents();

  expect(providerUsageKinds().find((entry) => entry.kind === kind)).toMatchObject({
    kind,
    title: "Fixture Usage",
    description: "Reads fixture quotas",
    url: "https://usage.fixture.test/v1",
    model: "fixture-usage-model",
    plugin: pluginId,
  });

  await saveProviders(
    {
      activeProviderId: "fixture-u",
      providers: [
        {
          id: "fixture-u",
          name: "Fixture Usage Provider",
          kind,
          url: "https://usage.fixture.test/v1",
          models: [{ id: "fixture-usage-model", alias: "fixture-usage-model" }],
          apiKey: "sk-usage",
        },
      ],
    },
    {},
  );

  const first = await providerUsage("fixture-u");
  expect(first).toMatchObject({
    status: "ready",
    currency: "USD",
    spend: "1.25",
    plan: "Starter",
    message: "call-1",
    quotas: [
      { modelId: "5h-window", remaining: "75", total: "100", unit: "%", percent: 75, status: "ok" },
    ],
  });

  // Second call within TTL hits the cache instead of re-invoking the plugin resolver.
  const second = await providerUsage("fixture-u");
  expect(second.message).toBe("call-1");
  expect(second.checkedAt).toBe(first.checkedAt);

  // Failing resolver turns into `unavailable` without leaking raw exception text.
  await saveProviders(
    {
      activeProviderId: "fixture-u",
      providers: [
        {
          id: "fixture-u",
          name: "Fixture Usage Provider",
          kind,
          url: "https://usage.fixture.test/v1",
          models: [{ id: "fixture-usage-model", alias: "fixture-usage-model" }],
          apiKey: "sk-fail",
        },
      ],
    },
    {},
  );
  const failed = await providerUsage("fixture-u");
  expect(failed.status).toBe("unavailable");
  expect(failed.message).toBe("Не удалось получить расход провайдера");

  // Disabling the plugin removes the resolver via PluginScope.
  const catalog = await setPluginEnabled(pluginId, false);
  await syncPluginAgents();
  expect(catalog.plugins.find((plugin) => plugin.id === pluginId)?.status).toBe("disabled");
  expect(providerUsageKinds().map((entry) => entry.kind)).not.toContain(kind);
  await expect(providerUsage("fixture-u")).rejects.toThrow(/не отдаёт расход/);
});
