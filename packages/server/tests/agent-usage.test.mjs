import { expect, onTestFinished, test } from "vite-plus/test";
import {
  agentUsageProvider,
  registerAgentBackend,
  unregisterAgentBackend,
} from "../modules/agent/index.ts";
import { readAgentUsageLimits } from "../modules/agent-usage/index.ts";

registerAgentBackend(
  { id: "usage-default", label: "Default", run: async () => {} },
  {
    asDefault: true,
  },
);

function register(id, usage, run = async () => {}) {
  registerAgentBackend({ id, label: id, run, usage });
  onTestFinished(() => {
    try {
      unregisterAgentBackend(id);
    } catch {
      /* The registry may already be cleaned by the test. */
    }
  });
}

test("a command provider returns normalized windows", async () => {
  register("usage-ready", {
    kind: "command",
    command: process.execPath,
    args: [
      "-e",
      "process.stdout.write(JSON.stringify({status:'ready',checkedAt:123,windows:{weekly:{usedPercent:42,resetsAt:1700000000,limited:false}}}))",
    ],
    timeoutMs: 5000,
  });
  const value = await readAgentUsageLimits("usage-ready");
  expect(value).toMatchObject({
    status: "ready",
    checkedAt: 123,
    windows: { weekly: { usedPercent: 42, resetsAt: 1700000000, limited: false } },
  });
});

test("a function provider returns normalized windows and its errors are explicit", async () => {
  register("usage-function", {
    kind: "function",
    read: () => ({
      status: "ready",
      windows: { total: { usedPercent: 42, resetsAt: 1700000000, limited: false } },
    }),
  });
  expect(await readAgentUsageLimits("usage-function")).toMatchObject({
    status: "ready",
    windows: { total: { usedPercent: 42, resetsAt: 1700000000, limited: false } },
  });

  register("usage-function-error", {
    kind: "function",
    read: () => {
      throw new Error("quota down");
    },
  });
  expect(await readAgentUsageLimits("usage-function-error")).toMatchObject({
    status: "unavailable",
    windows: null,
    message: "quota down",
  });

  register("usage-function-slow", {
    kind: "function",
    read: () => new Promise(() => {}),
    timeoutMs: 100,
  });
  expect(await readAgentUsageLimits("usage-function-slow")).toMatchObject({
    status: "unavailable",
    message: expect.stringMatching(/вовремя/),
  });
});

test("Codex top-level rolling and weekly windows are both normalized", async () => {
  register("usage-codex-windows", {
    kind: "function",
    read: () => ({
      status: "ready",
      rolling: { usedPercent: 96, resetsAt: 1700000000 },
      weekly: { usedPercent: 45, resetsAt: 1700604800 },
    }),
  });
  expect(await readAgentUsageLimits("usage-codex-windows")).toMatchObject({
    status: "ready",
    windows: {
      rolling: { usedPercent: 96, resetsAt: 1700000000 },
      weekly: { usedPercent: 45, resetsAt: 1700604800 },
    },
  });
});

test("a missing provider and a failing command are explicit unavailable answers", async () => {
  register("usage-none", undefined);
  expect(await readAgentUsageLimits("usage-none")).toMatchObject({
    status: "unavailable",
    windows: null,
  });

  register("usage-fail", {
    kind: "command",
    command: process.execPath,
    args: ["-e", "process.stderr.write('no quota');process.exit(2)"],
    timeoutMs: 5000,
  });
  expect(await readAgentUsageLimits("usage-fail")).toMatchObject({
    status: "unavailable",
    windows: null,
    message: "no quota",
  });
});

test("a provider that never answers is stopped by the timeout", async () => {
  register("usage-slow", {
    kind: "command",
    command: process.execPath,
    args: ["-e", "setTimeout(() => {}, 10000)"],
    timeoutMs: 100,
  });
  const value = await readAgentUsageLimits("usage-slow");
  expect(value.status).toBe("unavailable");
  expect(value.message).toMatch(/вовремя/);
});

test("the registry exposes the provider and drops it with the agent", () => {
  register("usage-provider", { kind: "command", command: "example", args: ["usage"] });
  expect(agentUsageProvider("usage-provider")).toEqual({
    kind: "command",
    command: "example",
    args: ["usage"],
  });
  unregisterAgentBackend("usage-provider");
  expect(agentUsageProvider("usage-provider")).toBeUndefined();
});
