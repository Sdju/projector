import { createRouteDispatcher } from "../../../packages/server/modules/transport/index.ts";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  GROK_USAGE_URL,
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
  readWatchedUsage,
  resetUsageWatch,
} from "../../../packages/server/modules/usage-watch/index.ts";
import {
  registerAgentBackend,
  unregisterAgentBackend,
} from "../../../packages/server/modules/agent/index.ts";
import { routes } from "../../../packages/server/routes/api/agent-usage.ts";

const agentId = "cursor-usage-fixture";
const billingCycleEndMs = Date.parse("2026-12-24T17:13:22Z");
const payload = {
  billingCycleEnd: String(billingCycleEndMs),
  planUsage: {
    autoPercentUsed: 3.25,
    apiPercentUsed: 26.2,
    totalPercentUsed: 5.35,
  },
};
const grokUsageProvider = createGrokUsageProvider(assertUsageNetworkContext, (checkedAt) =>
  readGrokLimits(assertUsageNetworkContext, checkedAt),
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
  resetUsageWatch();
});
beforeEach(() => {
  resetUsageWatch();
  resetUsageNetworkContext();
});

test("Grok windows normalize Grok Models (auto) and Other Models (api) percentages and reset", () => {
  const parsed = grokWindows(payload);
  expect(parsed.auto.usedPercent).toBe(3.25);
  expect(parsed.api.usedPercent).toBe(26.2);
  expect(parsed.auto.resetsAt).toBe(billingCycleEndMs / 1000);
  expect(parsed.api.resetsAt).toBe(billingCycleEndMs / 1000);
  expect(parsed.auto.limited).toBe(false);
  expect(parsed.api.limited).toBe(false);
  expect(
    grokWindows({ ...payload, planUsage: { ...payload.planUsage, apiPercentUsed: 100 } }).api
      .limited,
  ).toBe(true);
  expect(
    grokWindows({ ...payload, planUsage: { ...payload.planUsage, autoPercentUsed: 150 } }).auto
      .usedPercent,
  ).toBe(100);
  expect(grokWindows({ ...payload, billingCycleEnd: "invalid" }).auto.resetsAt).toBe(null);
  expect(grokWindows({ ...payload, billingCycleEnd: "2026-12-24T17:13:22Z" }).auto.resetsAt).toBe(
    billingCycleEndMs / 1000,
  );
  for (const value of [-1, NaN, Infinity, "42", null]) {
    expect(
      grokWindows({ ...payload, planUsage: { ...payload.planUsage, autoPercentUsed: value } }),
    ).toBe(null);
    expect(
      grokWindows({ ...payload, planUsage: { ...payload.planUsage, apiPercentUsed: value } }),
    ).toBe(null);
  }
  for (const value of [null, {}, { planUsage: {} }, { planUsage: { totalPercentUsed: 5 } }])
    expect(grokWindows(value)).toBe(null);
});

describe("Grok usage API is bounded, sanitized and cached", () => {
  let previousFetch;
  let previousAuth;
  beforeAll(() => {
    previousFetch = globalThis.fetch;
    previousAuth = process.env.GROK_AUTH_CONTENT;
    process.env.GROK_AUTH_CONTENT = JSON.stringify({
      "cursor::session": { key: "SECRET-TOKEN" },
    });
  });
  afterAll(() => {
    globalThis.fetch = previousFetch;
    if (previousAuth === undefined) delete process.env.GROK_AUTH_CONTENT;
    else process.env.GROK_AUTH_CONTENT = previousAuth;
  });

  test("concurrent polls, repeated reads and HTTP route share one API request", async () => {
    let regionCalls = 0;
    let grokCalls = 0;
    globalThis.fetch = async (url, options) => {
      if (url === "https://ipwho.is/") {
        expect(options.method ?? "GET").toBe("GET");
        expect(options.redirect).toBe("error");
        expect(options.signal instanceof AbortSignal).toBeTruthy();
        regionCalls++;
        return Response.json({ success: true, is_eu: true, ip: "SECRET" });
      }
      expect(url).toBe(GROK_USAGE_URL);
      expect(options.method).toBe("POST");
      expect(options.headers.Authorization).toBe("Bearer SECRET-TOKEN");
      expect(options.headers["Connect-Protocol-Version"]).toBe("1");
      expect(options.redirect).toBe("error");
      expect(options.signal instanceof AbortSignal).toBeTruthy();
      grokCalls++;
      return Response.json({ ...payload, account: "SECRET" });
    };
    const [a, b] = await Promise.all([readWatchedUsage(agentId), readWatchedUsage(agentId)]);
    expect(a).toBe(b);
    expect(a.status).toBe("ready");
    expect(a.windows.auto.usedPercent).toBe(3.25);
    expect(a.windows.api.usedPercent).toBe(26.2);
    expect(await readWatchedUsage(agentId)).toBe(a);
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
    const usageUrl = new URL(`/api/agent/usage/${agentId}`, "http://localhost");
    expect(await handleUsage({ res, method: "GET", path: usageUrl.pathname, url: usageUrl })).toBe(
      true,
    );
    expect(headers["Cache-Control"]).toBe("no-store");
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(body)).toStrictEqual(a);
    expect(body).not.toMatch(/SECRET|account/);
    expect(grokCalls).toBe(1);
    expect(regionCalls).toBe(1);
    expect(await handleUsage({ res, method: "POST", path: usageUrl.pathname, url: usageUrl })).toBe(
      false,
    );
    expect(handleUsage.allowed(usageUrl.pathname)).toEqual(["GET"]);
    resetUsageWatch();
    resetUsageNetworkContext();
    await readWatchedUsage(agentId);
    expect(grokCalls).toBe(2);
    expect(regionCalls).toBe(2);
  });

  test("failed network probe blocks the Grok API request", async () => {
    let grokCalls = 0;
    for (const body of [
      { success: false, is_eu: true, message: "SECRET" },
      { success: true, is_eu: false, country_code: "GB" },
      { success: true, ip: "SECRET" },
    ]) {
      globalThis.fetch = async (url) => {
        if (url === "https://ipwho.is/") return Response.json(body);
        grokCalls++;
        throw new Error("must not run after failed probe");
      };
      const result = await readWatchedUsage(agentId);
      expect(result.status).toBe("unavailable");
      expect(result.windows).toBe(null);
      expect(result.message).toMatch(/сетевой контекст/);
      expect(result.message).not.toMatch(/SECRET|GB/);
      resetUsageWatch();
    }
    expect(grokCalls).toBe(0);
  });

  test("API failures and malformed responses do not expose body or credentials", async () => {
    for (const response of [
      () => new Response("SECRET invalid JSON", { status: 200 }),
      () => Response.json({ status: "error", message: "SECRET" }),
      () => new Response("SECRET unauthorized", { status: 401 }),
    ]) {
      globalThis.fetch = async (url) =>
        url === "https://ipwho.is/" ? Response.json({ success: true, is_eu: true }) : response();
      const result = await readWatchedUsage(agentId);
      expect(result.status).toBe("unavailable");
      expect(result.windows).toBe(null);
      expect(result.message).not.toMatch(/SECRET/);
      resetUsageWatch();
      resetUsageNetworkContext();
    }
    globalThis.fetch = async (url) => {
      if (url === "https://ipwho.is/") return Response.json({ success: true, is_eu: true });
      throw new Error("SECRET network failure");
    };
    await expect(readGrokUsage(assertUsageNetworkContext, 10000)).rejects.toThrow(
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

  test("XDG file and Grok env override support both cursor::session.key and legacy accessToken", async () => {
    const authFile = join(directory, "grok", "auth.json");
    await writeFile(
      authFile,
      JSON.stringify({ "cursor::session": { key: "session-fixture", refresh_token: "r" } }),
    );
    expect(await readCursorAccessToken()).toBe("session-fixture");
    await writeFile(authFile, JSON.stringify({ accessToken: "file-fixture", refreshToken: "r" }));
    expect(await readCursorAccessToken()).toBe("file-fixture");
    process.env.GROK_AUTH_CONTENT = JSON.stringify({
      "cursor::session": { key: "env-session-fixture" },
    });
    expect(await readCursorAccessToken()).toBe("env-session-fixture");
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
