import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { acpControls } from "../../../packages/server/modules/agents/acp/acp-tools.ts";
import {
  installPlugin,
  removePlugin,
  setPluginEnabled,
  trustPlugin,
} from "../../../packages/server/modules/plugins/index.ts";
import { registerBuiltinAgents, syncPluginAgents } from "../../../packages/server/app/agents.ts";
import { readGrokLimits } from "../src/usage.ts";
import { runAgent } from "../../../packages/server/modules/agent/index.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const pluginId = "@ai-projector/cursor-agent";

test(
  "real Grok stdio handshake and usage",
  { skip: process.env.PROJECTOR_TEST_CURSOR !== "1" },
  async () => {
    execFileSync("vp", ["build", "--config", "plugins/cursor/vite.config.ts"], {
      cwd: root,
      stdio: "ignore",
    });
    await installPlugin(join(root, "plugins/cursor"));
    await trustPlugin(pluginId);
    await setPluginEnabled(pluginId, true);
    registerBuiltinAgents();
    await syncPluginAgents();
    const cwd = await mkdtemp(join(tmpdir(), "projector-cursor-live-"));
    try {
      const controls = await acpControls("cursor", cwd);
      expect(Array.isArray(controls)).toBe(true);
      expect(await readGrokLimits(async () => {})).toMatchObject({ status: "ready" });
      const events = [];
      await runAgent({
        backend: "cursor",
        cwd,
        message: "Reply with exactly OK and do not use tools.",
        emit: (event, data) => events.push([event, data]),
      });
      expect(events.filter(([event]) => event === "error")).toEqual([]);
      expect(
        events
          .filter(([event]) => event === "text")
          .map(([, data]) => data.text)
          .join("")
          .trim(),
      ).toBe("OK");
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await setPluginEnabled(pluginId, false);
      await removePlugin(pluginId);
    }
  },
);
