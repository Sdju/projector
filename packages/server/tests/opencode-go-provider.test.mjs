import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import {
  OPENCODE_GO_BASE_URL,
  OPENCODE_GO_PROVIDER_KIND,
  OPENCODE_GO_USAGE_URL,
  OPENCODE_GO_USER_AGENT,
} from "@ai-projector/core/modules/providers/opencode-go/index.ts";
import { remainingPercentOf } from "../modules/agent-routers/quota.ts";
import { fetchGoUsage } from "../modules/agents-integration/opencode/client.ts";
import {
  goProviderWindows,
  readOpenCodeGoProviderUsage,
} from "../modules/provider-kinds/opencode-go/index.ts";
import { registerBuiltinProviders } from "../app/providers.ts";
import { normalizeStoredProvider } from "../modules/providers/provider-normalize.ts";
import {
  chatProviderOptions,
  createChatModel,
  generateProviderText,
  inferProviderKind,
  listProviderModels,
  providerKindDriver,
} from "../modules/providers/index.ts";

registerBuiltinProviders();

const payload = {
  usage: {
    rolling: { status: "ok", percent: 30, resetsAt: "2026-11-21T15:00:00.000Z" },
    weekly: { status: "rate-limited", percent: 100, resetsAt: "2026-11-23T00:00:00.000Z" },
    monthly: { status: "ok", percent: 50, resetsAt: "2026-12-01T00:00:00.000Z" },
  },
};

test("Go kind pins the inference URL and OpenAI thinking dialect", () => {
  expect(inferProviderKind(OPENCODE_GO_BASE_URL)).toBe(OPENCODE_GO_PROVIDER_KIND);
  const driver = providerKindDriver(OPENCODE_GO_PROVIDER_KIND);
  expect(driver?.fixedUrl).toBe(OPENCODE_GO_BASE_URL);
  expect(driver?.thinkingStyle).toBe("openai");
  expect(driver?.headers).toEqual({ "User-Agent": OPENCODE_GO_USER_AGENT });
  const stored = normalizeStoredProvider(
    {
      id: "go",
      name: "OpenCode Go",
      kind: OPENCODE_GO_PROVIDER_KIND,
      url: "https://example.invalid/v1",
    },
    0,
  );
  expect(stored.url).toBe(OPENCODE_GO_BASE_URL);
  const model = createChatModel({
    id: "go",
    name: "OpenCode Go",
    kind: OPENCODE_GO_PROVIDER_KIND,
    thinkingStyle: "openai",
    url: OPENCODE_GO_BASE_URL,
    model: "kimi-k3",
    modelName: "kimi-k3",
    apiKey: "sk-go",
  });
  expect(model.provider).toBe("qwen-openai.chat");
  expect(chatProviderOptions(OPENCODE_GO_PROVIDER_KIND, { reasoning_effort: "high" })).toEqual({
    qwenOpenai: { reasoning_effort: "high" },
  });
});

test("Go windows map used percent and exhausted rolling/weekly/monthly meters", () => {
  const windows = goProviderWindows(payload);
  expect(windows.map((item) => item.name)).toEqual(["rolling", "weekly", "monthly"]);
  expect(windows[0]).toMatchObject({ label: "5 часов", usedPercent: 30, limited: false });
  expect(windows[1]).toMatchObject({ label: "Неделя", usedPercent: 100, limited: true });
  expect(windows[2].resetsAt).toBe(Date.parse(payload.usage.monthly.resetsAt) / 1000);
  expect(goProviderWindows({})).toBe(null);
  const now = Date.now();
  const fresh = windows.map((window, index) => ({
    ...window,
    resetsAt: now / 1000 + (index + 1) * 3600,
  }));
  const remaining = remainingPercentOf(
    {
      status: "ready",
      period: null,
      currency: null,
      spend: null,
      quotas: [],
      windows: fresh,
      plan: "OpenCode Go",
      credits: null,
      checkedAt: now,
      message: null,
    },
    { id: "c1", backend: "projector", selection: {} },
    {
      id: "go",
      name: "OpenCode Go",
      kind: OPENCODE_GO_PROVIDER_KIND,
      thinkingStyle: "openai",
      url: OPENCODE_GO_BASE_URL,
      model: "kimi-k3",
      modelName: "kimi-k3",
      apiKey: "",
    },
    now,
  );
  expect(remaining).toBe(0);
  const expired = remainingPercentOf(
    {
      status: "ready",
      period: null,
      currency: null,
      spend: null,
      quotas: [],
      windows: windows.map((window) => ({ ...window, resetsAt: now / 1000 - 60 })),
      plan: "OpenCode Go",
      credits: null,
      checkedAt: now,
      message: null,
    },
    { id: "c1", backend: "projector", selection: {} },
    {
      id: "go",
      name: "OpenCode Go",
      kind: OPENCODE_GO_PROVIDER_KIND,
      thinkingStyle: "openai",
      url: OPENCODE_GO_BASE_URL,
      model: "kimi-k3",
      modelName: "kimi-k3",
      apiKey: "",
    },
    now,
  );
  expect(expired).toBeUndefined();
});

describe("Go usage HTTP", () => {
  let previousFetch;
  beforeAll(() => {
    previousFetch = globalThis.fetch;
  });
  afterAll(() => {
    globalThis.fetch = previousFetch;
  });

  test("provider usage reads the vault key against /inference/go and hides upstream bodies", async () => {
    const context = {
      id: "go",
      name: "OpenCode Go",
      kind: OPENCODE_GO_PROVIDER_KIND,
      url: OPENCODE_GO_BASE_URL,
      apiKey: "sk-go-secret",
      signal: AbortSignal.timeout(5000),
    };
    globalThis.fetch = async (url, options) => {
      expect(url).toBe(OPENCODE_GO_USAGE_URL);
      expect(options.headers.Authorization).toBe("Bearer sk-go-secret");
      expect(options.redirect).toBe("error");
      return Response.json({ ...payload, account: "SECRET" });
    };
    const ready = await readOpenCodeGoProviderUsage(context);
    expect(ready.status).toBe("ready");
    expect(ready.plan).toBe("OpenCode Go");
    expect(ready.windows).toHaveLength(3);
    expect(JSON.stringify(ready)).not.toMatch(/SECRET|sk-go-secret/);

    globalThis.fetch = async () => new Response("SECRET upstream", { status: 401 });
    const denied = await readOpenCodeGoProviderUsage(context);
    expect(denied.status).toBe("unavailable");
    expect(denied.message).toMatch(/отклонён/);
    expect(JSON.stringify(denied)).not.toMatch(/SECRET|sk-go-secret/);

    const empty = await readOpenCodeGoProviderUsage({ ...context, apiKey: "  " });
    expect(empty.message).toMatch(/Сохраните ключ/);
  });

  test("Go model listing sends the driver User-Agent and key", async () => {
    const requests = [];
    const urlText = (url) =>
      typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    globalThis.fetch = async (url, options) => {
      requests.push({ url: urlText(url), headers: options.headers });
      return Response.json({ data: [{ id: "kimi-k3" }] });
    };
    const listed = await listProviderModels({
      url: OPENCODE_GO_BASE_URL,
      kind: OPENCODE_GO_PROVIDER_KIND,
      apiKey: "sk-go-secret",
    });
    expect(listed.models).toContain("kimi-k3");
    const request = requests.find((item) => item.url === `${OPENCODE_GO_BASE_URL}/models`);
    expect(request?.headers["User-Agent"]).toBe(OPENCODE_GO_USER_AGENT);
    expect(request?.headers.Authorization).toBe("Bearer sk-go-secret");
  });

  test("Go chat sends a stable conversation session header", async () => {
    let request;
    globalThis.fetch = async (url, init) => {
      request = { url, init };
      return Response.json({
        id: "chatcmpl-1",
        object: "chat.completion",
        created: 1_700_000_000,
        model: "kimi-k3",
        choices: [
          { index: 0, message: { role: "assistant", content: "готово" }, finish_reason: "stop" },
        ],
        usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
      });
    };
    const model = createChatModel(
      {
        id: "go",
        name: "OpenCode Go",
        kind: OPENCODE_GO_PROVIDER_KIND,
        thinkingStyle: "openai",
        url: OPENCODE_GO_BASE_URL,
        model: "kimi-k3",
        modelName: "kimi-k3",
        apiKey: "sk-go-secret",
      },
      "kimi-k3",
      false,
      "chat:project-1",
    );
    const result = await generateProviderText({ model, prompt: "привет", maxRetries: 0 });
    expect(result.text).toBe("готово");
    const headers = new Headers(request.init.headers);
    expect(headers.get("x-opencode-session")).toBe("chat:project-1");
  });

  test("CLI usage fetch still maps 401 to opencode login", async () => {
    globalThis.fetch = async () => new Response("nope", { status: 401 });
    await expect(fetchGoUsage("cli-key", 1000, "cli")).rejects.toThrow(/opencode auth login/);
  });
});
