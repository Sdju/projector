import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, onTestFinished, test } from "vite-plus/test";
import { dataDir } from "../../core/modules/app-paths/index.ts";
import { loadHostedPluginGuards } from "../app/hosted-guards.ts";
import {
  clearAgentGuards,
  evaluateAgentGuards,
  listAgentGuards,
  registerAgentGuard,
} from "../modules/agent-guards/index.ts";
import { decidePermission } from "../modules/agents/acp/acp-permission.ts";
import { clearPluginBalances } from "../modules/agents/plugin/index.ts";
import {
  installPlugin,
  pluginsDirectory,
  removePlugin,
  setPluginEnabled,
} from "../modules/plugins/index.ts";

afterEach(() => {
  clearAgentGuards();
});

describe("agent-guards pipeline", () => {
  test("evaluates by priority, short-circuits on deny, and runs monotonic guards after regular ask", async () => {
    const order = [];
    registerAgentGuard("@example/a", {
      id: "ask-low",
      priority: 1,
      check() {
        order.push("ask-low");
        return { decision: "ask", reason: "Нужно подтверждение" };
      },
    });
    registerAgentGuard("@example/b", {
      id: "pass-high",
      priority: 10,
      check() {
        order.push("pass-high");
        return { decision: "pass" };
      },
    });
    const disposeMonotonic = registerAgentGuard("@example/c", {
      id: "monotonic-deny",
      monotonic: true,
      check(call) {
        order.push("monotonic-deny");
        if (call.tool === "bash") return { decision: "deny", reason: "Запрещённый bash" };
        return { decision: "pass" };
      },
    });

    // Regular guards run in priority order, then monotonic guard denies even though regular asked.
    const denied = await evaluateAgentGuards({ agent: "projector", tool: "bash", input: {} });
    expect(denied).toEqual({
      decision: "deny",
      reason: "Запрещённый bash",
      source: "@example/c/monotonic-deny",
    });
    expect(order).toEqual(["pass-high", "ask-low", "monotonic-deny"]);

    // After disposing monotonic guard, regular ask takes effect.
    disposeMonotonic();
    const asked = await evaluateAgentGuards({ agent: "projector", tool: "bash", input: {} });
    expect(asked).toEqual({
      decision: "ask",
      reason: "Нужно подтверждение",
      source: "@example/a/ask-low",
    });
    expect(listAgentGuards().map((g) => g.id)).toEqual(["pass-high", "ask-low"]);
  });

  test("supports fail-open (pass) and fail-closed (deny) onError for throws and timeouts", async () => {
    registerAgentGuard("@example/flaky", {
      id: "pass-on-error",
      onError: "pass",
      check() {
        throw new Error("transient");
      },
    });
    const passed = await evaluateAgentGuards({ agent: "projector", tool: "read", input: {} });
    expect(passed).toEqual({ decision: "pass" });

    registerAgentGuard("@example/strict", {
      id: "deny-on-error",
      onError: "deny",
      check() {
        throw new Error("vault locked");
      },
    });
    const denied = await evaluateAgentGuards({ agent: "projector", tool: "read", input: {} });
    expect(denied.decision).toBe("deny");
    expect(denied.source).toBe("@example/strict/deny-on-error");
    expect(denied.reason).toContain("vault locked");

    clearAgentGuards();
    registerAgentGuard("@example/slow", {
      id: "timeout-deny",
      onError: "deny",
      timeoutMs: 100,
      check: () => new Promise(() => {}),
    });
    const timedOut = await evaluateAgentGuards({ agent: "projector", tool: "read", input: {} });
    expect(timedOut.decision).toBe("deny");
    expect(timedOut.reason).toContain("таймаут");
  });

  test("respects string and RegExp tool matchers and rejects duplicate ids per plugin", async () => {
    registerAgentGuard("@example/m", {
      id: "only-bash",
      matcher: "bash",
      check: () => ({ decision: "deny", reason: "no bash" }),
    });
    registerAgentGuard("@example/m", {
      id: "mcp-prefix",
      matcher: /^mcp_/,
      check: () => ({ decision: "deny", reason: "no mcp" }),
    });
    expect(() =>
      registerAgentGuard("@example/m", { id: "only-bash", check: () => ({ decision: "pass" }) }),
    ).toThrow(/уже зарегистрирован/);

    expect(
      (await evaluateAgentGuards({ agent: "projector", tool: "read", input: {} })).decision,
    ).toBe("pass");
    expect(
      (await evaluateAgentGuards({ agent: "projector", tool: "bash", input: {} })).decision,
    ).toBe("deny");
    expect(
      (await evaluateAgentGuards({ agent: "projector", tool: "mcp_git", input: {} })).decision,
    ).toBe("deny");
  });

  test("ACP decidePermission blocks denied tool calls without prompting user", async () => {
    registerAgentGuard("@example/acp-guard", {
      id: "block-rm",
      matcher: "bash",
      check(call) {
        const cmd = String((call.input ?? {}).command ?? "");
        if (cmd.includes("rm -rf")) return { decision: "deny", reason: "Опасная команда" };
        return { decision: "pass" };
      },
    });
    let approveCalls = 0;
    const result = await decidePermission(
      {
        message: "run",
        emit: () => {},
        approve: async () => {
          approveCalls += 1;
          return true;
        },
      },
      {
        toolCall: { kind: "execute", rawInput: { command: "rm -rf /tmp/x" } },
        options: [
          { optionId: "allow-1", kind: "allow_once" },
          { optionId: "reject-1", kind: "reject_once" },
        ],
      },
      undefined,
      "cursor",
    );
    expect(approveCalls).toBe(0);
    expect(result).toEqual({ outcome: { outcome: "selected", optionId: "reject-1" } });
  });

  test("loadHostedPluginGuards loads enabled server-only guard plugins and skips disabled or already-loaded entries", async () => {
    await rm(pluginsDirectory(), { recursive: true, force: true });
    await rm(join(dataDir(), "plugins.json"), { force: true });
    const dir = await mkdtemp(join(tmpdir(), "projector-hosted-guard-"));
    const source = join(dir, "guard-plugin");
    const pluginId = "@projector-tests/hosted-guard";
    await rm(source, { recursive: true, force: true });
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
              http: [{ id: "status", path: "status", methods: ["GET"] }],
            },
          },
        },
        null,
        2,
      ),
    );
    await writeFile(
      join(source, "server.cjs"),
      `exports.createPlugin = (api) => {
  api.http.register({
    id: "status",
    handle(ctx) {
      ctx.json(200, { ok: true });
    },
  });
  api.agents.guards.register({
    id: "hosted-block",
    matcher: "bash",
    monotonic: true,
    onError: "deny",
    check() {
      return { decision: "deny", reason: "Запрещено в hosted-раннере" };
    },
  });
};
`,
    );
    onTestFinished(async () => {
      clearPluginBalances(pluginId);
      clearAgentGuards();
      await removePlugin(pluginId).catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
    });

    const installed = await installPlugin(source, { trust: true });
    const info = installed.plugins.find((item) => item.id === pluginId);
    expect(info?.status).toBe("enabled");
    expect(info?.server).toBeTruthy();

    // Simulate a fresh hosted runner process with an empty guard registry.
    clearPluginBalances(pluginId);
    clearAgentGuards();
    expect(listAgentGuards()).toEqual([]);

    await loadHostedPluginGuards();
    expect(listAgentGuards()).toEqual([
      {
        plugin: pluginId,
        id: "hosted-block",
        priority: 0,
        onError: "deny",
        monotonic: true,
      },
    ]);
    const verdict = await evaluateAgentGuards({ agent: "projector", tool: "bash", input: {} });
    expect(verdict).toEqual({
      decision: "deny",
      reason: "Запрещено в hosted-раннере",
      source: `${pluginId}/hosted-block`,
    });

    // `skipEntry` avoids double-loading the plugin already loaded by `plugin-runner.ts`.
    clearPluginBalances(pluginId);
    clearAgentGuards();
    await loadHostedPluginGuards({ skipEntry: info.server });
    expect(listAgentGuards()).toEqual([]);

    // Disabled plugins must not register guards in hosted runners.
    await setPluginEnabled(pluginId, false);
    clearPluginBalances(pluginId);
    clearAgentGuards();
    await loadHostedPluginGuards();
    expect(listAgentGuards()).toEqual([]);
  });
});
