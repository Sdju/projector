import { afterEach, describe, expect, test } from "vite-plus/test";
import {
  clearAgentGuards,
  evaluateAgentGuards,
  listAgentGuards,
  registerAgentGuard,
} from "../modules/agent-guards/index.ts";
import { decidePermission } from "../modules/agents/acp/acp-permission.ts";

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
});
