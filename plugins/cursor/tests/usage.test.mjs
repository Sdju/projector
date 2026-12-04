import { createRouteDispatcher } from "../../../packages/server/modules/transport/index.ts";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createGrokUsageProvider,
  grokWindows,
  readGrokLimits,
  readGrokUsage,
} from "../src/usage.ts";
import { readCursorAccessToken } from "../src/session.ts";
import {
  assertUsageNetworkContext,
  resetUsageNetworkContext,
} from "../../../packages/server/modules/network/index.ts";
import {
  readAgentUsageLimits,
  resetAgentUsageCache,
} from "../../../packages/server/modules/agent-usage/index.ts";
import {
  registerAgentBackend,
  unregisterAgentBackend,
} from "../../../packages/server/modules/agent/index.ts";
import { routes } from "../../../packages/server/routes/api/agent-usage.ts";

const agentId = "cursor-usage-fixture";
const payload = {
  status: "ok",
  plan: "Pro",
  period: "monthly",
  usedPercent: 15.5,
  resetsAt: "2026-12-24T17:13:22Z",
  payAsYouGo: { mode: "disabled" },
  partialFailure: null,
};
let usageRunner = async () => JSON.stringify(payload);
const grokUsageProvider = createGrokUsageProvider(assertUsageNetworkContext, (checkedAt) =>
  readGrokLimits(assertUsageNetworkContext, checkedAt, (timeout) => usageRunner(timeout)),
);
const handleUsage = createRouteDispatcher(routes);

beforeAll(() => {
  registerAgentBackend({
    id: agentId,
    label: "Grok usage",
    run: async () => {},
    usage: grokUsageProvider,
  });
});
afterAll(() => {
  try {
    unregisterAgentBackend(agentId);
  } catch {
    /* The registry may already be cleaned by the test. */
  }
  resetAgentUsageCache();
});
beforeEach(() => {
  usageRunner = async () => JSON.stringify(payload);
  resetAgentUsageCache();
  resetUsageNetworkContext();
});

test("Grok windows normalize the monthly percentage, reset and exhausted limit", () => {
  const parsed = grokWindows(payload);
  expect(parsed.total.usedPercent).toBe(15.5);
  expect(parsed.total.resetsAt).toBe(Date.parse(payload.resetsAt) / 1000);
  expect(parsed.total.limited).toBe(false);
  expect(grokWindows({ ...payload, usedPercent: 100 }).total.limited).toBe(true);
  expect(grokWindows({ ...payload, usedPercent: 150 }).total.usedPercent).toBe(100);
  expect(grokWindows({ ...payload, resetsAt: "invalid" }).total.resetsAt).toBe(null);
  for (const value of [-1, NaN, Infinity, "42", null])
    expect(grokWindows({ ...payload, usedPercent: value })).toBe(null);
  for (const value of [null, {}, { ...payload, status: "error" }, { usedPercent: 1 }])
    expect(grokWindows(value)).toBe(null);
});

describe("Grok usage CLI is bounded, sanitized and cached", () => {
  let previousFetch;
  beforeAll(() => {
    previousFetch = globalThis.fetch;
  });
  afterAll(() => {
    globalThis.fetch = previousFetch;
  });

  test("concurrent polls, repeated reads and HTTP route share one CLI request", async () => {
    let regionCalls = 0;
    let grokCalls = 0;
    globalThis.fetch = async (url, options) => {
      expect(url).toBe("https://ipwho.is/");
      expect(options.method ?? "GET").toBe("GET");
      expect(options.redirect).toBe("error");
      expect(options.signal instanceof AbortSignal).toBeTruthy();
      regionCalls++;
      return Response.json({ success: true, is_eu: true, ip: "SECRET" });
    };
    usageRunner = async (timeout) => {
      grokCalls++;
      expect(timeout).toBe(10000);
      return JSON.stringify({ ...payload, account: "SECRET" });
    };
    const [a, b] = await Promise.all([
      readAgentUsageLimits(agentId),
      readAgentUsageLimits(agentId),
    ]);
    expect(a).toBe(b);
    expect(a.status).toBe("ready");
    expect(a.windows.total.usedPercent).toBe(15.5);
    expect(await readAgentUsageLimits(agentId)).toBe(a);
    const headers = {};
    let body;
    const res = {
      setHeader: (key, value) => {
        headers[key] = value;
      },
      end: (value) => {
        body = value;
      },
    };
    expect(await handleUsage({ res, method: "GET", path: `/api/agent/usage/${agentId}` })).toBe(
      true,
    );
    expect(headers["Cache-Control"]).toBe("no-store");
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(body)).toStrictEqual(a);
    expect(body).not.toMatch(/SECRET|account/);
    expect(grokCalls).toBe(1);
    expect(regionCalls).toBe(1);
    expect(await handleUsage({ res, method: "POST", path: `/api/agent/usage/${agentId}` })).toBe(
      true,
    );
    expect(res.statusCode).toBe(405);
    resetAgentUsageCache();
    resetUsageNetworkContext();
    await readAgentUsageLimits(agentId);
    expect(grokCalls).toBe(2);
    expect(regionCalls).toBe(2);
  });

  test("failed network probe blocks the Grok CLI request", async () => {
    let grokCalls = 0;
    for (const body of [
      { success: false, is_eu: true, message: "SECRET" },
      { success: true, is_eu: false, country_code: "GB" },
      { success: true, ip: "SECRET" },
    ]) {
      globalThis.fetch = async () => Response.json(body);
      usageRunner = async () => {
        grokCalls++;
        throw new Error("must not run after failed probe");
      };
      const result = await readAgentUsageLimits(agentId);
      expect(result.status).toBe("unavailable");
      expect(result.windows).toBe(null);
      expect(result.message).toMatch(/сетевой контекст/);
      expect(result.message).not.toMatch(/SECRET|GB/);
      resetAgentUsageCache();
    }
    expect(grokCalls).toBe(0);
  });

  test("CLI failures and malformed responses do not expose stderr or credentials", async () => {
    for (const output of [
      "SECRET invalid JSON",
      JSON.stringify({ status: "error", message: "SECRET" }),
    ]) {
      globalThis.fetch = async () => Response.json({ success: true, is_eu: true });
      usageRunner = async () => output;
      const result = await readAgentUsageLimits(agentId);
      expect(result.status).toBe("unavailable");
      expect(result.windows).toBe(null);
      expect(result.message).not.toMatch(/SECRET/);
      resetAgentUsageCache();
      resetUsageNetworkContext();
    }
    usageRunner = async () => {
      throw new Error("SECRET stderr");
    };
    await expect(readGrokUsage(assertUsageNetworkContext, 10000, usageRunner)).rejects.toThrow(
      /Не удалось получить лимиты Grok/,
    );
  });
});

describe("Grok auth supports the new CLI and legacy Cursor locations", () => {
  let directory, previousEnv;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "projector-grok-"));
    previousEnv = {
      XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
      GROK_AUTH_CONTENT: process.env.GROK_AUTH_CONTENT,
      CURSOR_AUTH_CONTENT: process.env.CURSOR_AUTH_CONTENT,
    };
    process.env.XDG_CONFIG_HOME = directory;
    delete process.env.GROK_AUTH_CONTENT;
    delete process.env.CURSOR_AUTH_CONTENT;
    await mkdir(join(directory, "grok"));
  });
  afterAll(async () => {
    for (const [name, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(directory, { recursive: true, force: true });
  });

  test("XDG file and Grok env override use only the access token", async () => {
    const authFile = join(directory, "grok", "auth.json");
    await writeFile(authFile, JSON.stringify({ accessToken: "file-fixture", refreshToken: "r" }));
    expect(await readCursorAccessToken()).toBe("file-fixture");
    process.env.GROK_AUTH_CONTENT = JSON.stringify({ accessToken: "env-fixture" });
    expect(await readCursorAccessToken()).toBe("env-fixture");
    delete process.env.GROK_AUTH_CONTENT;
  });

  test("missing or malformed auth never leaks file contents", async () => {
    const authFile = join(directory, "grok", "auth.json");
    await writeFile(authFile, "SECRET invalid JSON");
    await expect(readCursorAccessToken()).rejects.toSatisfy(
      (error) =>
        !error.message.includes("SECRET") && /Авторизация Grok недоступна/.test(error.message),
    );
  });
});
