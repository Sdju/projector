import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, onTestFinished, test } from "vite-plus/test";
import { dataDir } from "../../../packages/core/modules/app-paths/index.ts";
import { listAgentBackends } from "../../../packages/server/modules/agent/index.ts";
import { readAgentUsageLimits } from "../../../packages/server/modules/agent-usage/index.ts";
import { acpProgram } from "../../../packages/server/modules/agents/acp/acp-programs.ts";
import {
  installPlugin,
  pluginsDirectory,
  removePlugin,
  setPluginEnabled,
  trustPlugin,
} from "../../../packages/server/modules/plugins/index.ts";
import { registerBuiltinAgents, syncPluginAgents } from "../../../packages/server/app/agents.ts";
import { usageLogReaders } from "../../../packages/server/modules/usage-log/index.ts";
import { resetUsageNetworkContext } from "../../../packages/server/modules/network/index.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const source = join(root, "plugins/cursor");
const pluginId = "@ai-projector/cursor-agent";

beforeEach(async () => {
  resetUsageNetworkContext();
  await rm(pluginsDirectory(), { recursive: true, force: true });
  await rm(join(dataDir(), "plugins.json"), { force: true });
});

async function cleanup() {
  try {
    await removePlugin(pluginId);
  } catch {
    /* The package may already be gone. */
  }
}

test("the Grok plugin installs, trusts, loads its code entry and disappears when disabled", async () => {
  onTestFinished(cleanup);
  // The built entry is gitignored; build it here so the test exercises the real loading path.
  execFileSync("vp", ["build", "--config", "plugins/cursor/vite.config.ts"], {
    cwd: root,
    stdio: "ignore",
  });

  const installed = await installPlugin(source);
  const plugin = installed.plugins.find((item) => item.id === pluginId);
  expect(plugin).toMatchObject({ enabled: false, trusted: false, code: true });
  expect(plugin.agents.map((agent) => agent.id)).toEqual(["cursor"]);

  await expect(setPluginEnabled(pluginId, true)).rejects.toThrow(/доверие/);
  await trustPlugin(pluginId);
  await setPluginEnabled(pluginId, true);

  registerBuiltinAgents();
  await syncPluginAgents();

  const backend = listAgentBackends().find((item) => item.id === "cursor");
  expect(backend).toMatchObject({
    id: "cursor",
    label: "Grok",
    caption: "Запустит Grok Agent",
    program: "cursor",
    usageUrl: "/api/agent/usage/cursor",
    plan: { tools: ["create_plan", "update_todos"] },
  });
  expect(backend.icon).toBeUndefined();
  expect(backend.iconSvg).toMatch(/<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  expect(backend.iconSvg).toMatch(/viewBox="0 0 24 24"/);
  expect(backend.usageWindows?.map((window) => window.name)).toEqual(["auto", "api"]);
  expect(backend.usageWindows?.map((window) => window.shortLabel)).toEqual(["мес", "мес"]);
  expect(backend.usageWindows?.map((window) => window.group)).toEqual([
    "Модели Grok",
    "Другие модели",
  ]);
  expect(usageLogReaders().find((reader) => reader.agent === "cursor")).toMatchObject({
    label: "Grok",
  });
  const program = acpProgram("cursor");
  expect(program.dialect).toBeTypeOf("function");
  expect(Object.keys(program.extensions ?? {}).sort()).toEqual([
    "cursor/ask_question",
    "cursor/create_plan",
    "cursor/generate_image",
    "cursor/task",
    "cursor/update_todos",
  ]);

  await setPluginEnabled(pluginId, false);
  expect(listAgentBackends().some((item) => item.id === "cursor")).toBe(false);
  expect(usageLogReaders().some((reader) => reader.agent === "cursor")).toBe(false);
  expect(await readAgentUsageLimits("cursor")).toMatchObject({
    status: "unavailable",
    windows: null,
    message: "Агент не сообщает лимиты",
  });
});
