import { createHash } from "node:crypto";
import { get as httpGet } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { dataDir, writeNetworkMode } from "@ai-projector/core/modules/app-paths/index.ts";
import { APICallError, StreamProviderError, jsonSchema, tool } from "ai";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { CHATGPT_BASE_URL, CHATGPT_USAGE_URL } from "@ai-projector/core/modules/providers/index.ts";
import { withRequestOrigin } from "../modules/access/index.ts";
import { registerBuiltinProviderDrivers } from "../app/providers.ts";
import {
  CHATGPT_DYNAMIC_CLIENT_ID,
  CHATGPT_ISSUER,
  CHATGPT_JWKS_URL,
  CHATGPT_PLAN_LIMIT_CODE,
  CHATGPT_REVOKE_URL,
  CHATGPT_TOKEN_URL,
  chatgptAccessToken,
  chatgptFallbackModels,
  chatgptModel,
  chatgptModelContext,
  fetchChatgptModels,
  readChatgptCredential,
  readChatgptRegistration,
  saveChatgptCredential,
  setChatgptBackgroundAllowed,
  setChatgptPersonalAccess,
  useChatgptVault,
} from "../modules/provider-chatgpt/index.ts";
import { failureFromError } from "../modules/agent/index.ts";
import { isRetryable } from "../modules/agents/projector/projector-retry.ts";
import { authorizeURL, applyLogin, pkce } from "../modules/provider-chatgpt-login/oauth.ts";
import {
  beginChatgptLogin,
  cancelChatgptLogin,
  logoutChatgpt,
  pollChatgptLogin,
} from "../modules/provider-chatgpt-login/index.ts";
import { createVault } from "../modules/secrets/index.ts";
import { publicProviders } from "../modules/providers/provider-normalize.ts";
import {
  chatProviderOptions,
  createChatModel,
  generateProviderText,
  loadPublicProviders,
  quietChatModel,
  resolveOpenAIProvider,
  saveProviders,
} from "../modules/providers/index.ts";

registerBuiltinProviderDrivers();

function fakeKeyring() {
  const items = new Map();
  useChatgptVault(
    createVault(
      {
        available: async () => true,
        get: async (key) => items.get(key.account),
        set: async (key, _label, value) => items.set(key.account, value),
        delete: async (key) => items.delete(key.account),
      },
      () => undefined,
    ),
  );
  return items;
}

function credential(overrides = {}) {
  return {
    access: "access-1",
    refresh: "refresh-1",
    expires: Date.now() + 3_600_000,
    clientID: "oaiapp_test",
    scopes: ["chatgpt.tokens.use.direct"],
    ...overrides,
  };
}

const base64url = (buffer) => buffer.toString("base64url");
const signingKeys = generateKeyPair("RS256");
const urlText = (url) => (typeof url === "string" ? url : url instanceof URL ? url.href : url.url);
const bodyText = (body) =>
  typeof body === "string"
    ? body
    : body instanceof URLSearchParams
      ? body.toString()
      : JSON.stringify(body);

describe("ChatGPT sign-in URL", () => {
  test("asks for plan usage with the contract fields", () => {
    const url = new URL(
      authorizeURL("http://127.0.0.1:1455/auth/callback", "st", "no", "ch", "urn:uuid:host"),
    );
    expect(url.origin).toBe(CHATGPT_ISSUER);
    expect(url.pathname).toBe("/api/accounts/authorize");
    expect(url.searchParams.get("client_id")).toBe(CHATGPT_DYNAMIC_CLIENT_ID);
    expect(url.searchParams.get("agent_name_hint")).toBe("Projector");
    expect(url.searchParams.get("ext_agent_host_id")).toBe("urn:uuid:host");
    expect(url.searchParams.get("resource")).toBe(CHATGPT_BASE_URL);
    expect(url.searchParams.get("scope")).toContain("chatgpt.tokens.use.direct");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:1455/auth/callback");
  });

  test("reuses an issued client without naming the agent again", () => {
    const url = new URL(
      authorizeURL("http://127.0.0.1:9/auth/callback", "s", "n", "c", "host", "oaiapp_saved"),
    );
    expect(url.searchParams.get("client_id")).toBe("oaiapp_saved");
    expect(url.searchParams.has("agent_name_hint")).toBe(false);
  });

  test("PKCE challenge is the S256 digest of the verifier", () => {
    const { verifier, challenge } = pkce();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(base64url(createHash("sha256").update(verifier).digest()));
  });
});

describe("ChatGPT provider model", () => {
  test("plan quota errors stop retries whether they arrive over HTTP or SSE", () => {
    const http = new APICallError({
      message: "Quota reached",
      url: CHATGPT_BASE_URL,
      requestBodyValues: {},
      statusCode: 429,
      data: { error: { code: CHATGPT_PLAN_LIMIT_CODE } },
    });
    const sse = new StreamProviderError({
      message: "Quota reached",
      code: CHATGPT_PLAN_LIMIT_CODE,
    });
    for (const error of [http, sse]) {
      expect(isRetryable(error)).toBe(false);
      expect(failureFromError(error)).toMatchObject({
        class: "usage_limit",
        code: CHATGPT_PLAN_LIMIT_CODE,
        retryable: false,
        action: {
          label: "Управлять расходом в ChatGPT",
          url: CHATGPT_USAGE_URL,
        },
      });
    }
    expect(
      isRetryable(
        new APICallError({
          message: "Rate limit",
          url: CHATGPT_BASE_URL,
          requestBodyValues: {},
          statusCode: 429,
        }),
      ),
    ).toBe(true);
  });

  test("capabilities follow the plan's context defaults", () => {
    expect(chatgptModelContext("gpt-5.6-luna")).toBe(272_000);
    expect(chatgptModelContext("gpt-6-astra")).toBe(272_000);
    expect(chatgptModelContext("gpt-6.1-sol")).toBe(500_000);
    expect(chatgptModelContext("gpt-6.2-sol")).toBe(500_000);
  });

  test("the plan's model list uses slug and hides internal entries", async () => {
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          models: [
            { slug: "gpt-6.2-sol", visibility: "list", supported_in_api: true },
            { slug: "gpt-6.2-astra", visibility: "list", supported_in_api: true },
            { slug: "gpt-reserve", visibility: "hide", supported_in_api: true },
            { slug: "codex-auto-review", visibility: "hide", supported_in_api: true },
            { slug: "text-embedding-3-large", visibility: "list", supported_in_api: true },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    try {
      expect(await fetchChatgptModels("access")).toEqual(["gpt-6.2-astra", "gpt-6.2-sol"]);
    } finally {
      globalThis.fetch = previousFetch;
    }
    expect(chatgptFallbackModels()).toContain("gpt-5.6-luna");
    expect(chatgptFallbackModels().length).toBeGreaterThan(5);
  });

  test("Responses options use the openai key and a supported effort", () => {
    expect(chatProviderOptions("chatgpt", { reasoning_effort: "minimal" })).toEqual({
      openai: { reasoningEffort: "low" },
    });
    expect(chatProviderOptions("chatgpt", { reasoning_effort: "high" })).toEqual({
      openai: { reasoningEffort: "high" },
    });
    expect(chatProviderOptions("qwen", { enable_thinking: true })).toEqual({
      qwenOpenai: { enable_thinking: true },
    });
    expect(chatProviderOptions("chatgpt", undefined)).toBeUndefined();
  });

  test("the model is created through the Responses client", () => {
    const model = createChatModel(
      {
        id: "p1",
        name: "ChatGPT",
        kind: "chatgpt",
        thinkingStyle: "openai",
        url: CHATGPT_BASE_URL,
        model: "gpt-6.1-sol",
        modelName: "gpt-6.1-sol",
        apiKey: "",
      },
      "gpt-6.1-sol",
    );
    expect(model.provider).toBe("chatgpt.responses");
    expect(model.modelId).toBe("gpt-6.1-sol");
  });
});

describe("ChatGPT tokens", () => {
  let directory;
  const previousEnv = process.env.XDG_DATA_HOME;
  const previousNetwork = process.env.PROJECTOR_NETWORK;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "projector-chatgpt-"));
    process.env.XDG_DATA_HOME = directory;
    delete process.env.PROJECTOR_NETWORK;
  });

  afterEach(async () => {
    if (previousEnv === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previousEnv;
    if (previousNetwork === undefined) delete process.env.PROJECTOR_NETWORK;
    else process.env.PROJECTOR_NETWORK = previousNetwork;
    await rm(directory, { recursive: true, force: true });
  });

  test("a fresh token is kept in the vault and reported as a configured key", async () => {
    fakeKeyring();
    await saveChatgptCredential("p1", credential());
    expect((await readChatgptCredential("p1"))?.access).toBe("access-1");
    const [row] = await publicProviders(
      [
        {
          id: "p1",
          name: "ChatGPT",
          kind: "chatgpt",
          thinkingStyle: "openai",
          url: CHATGPT_BASE_URL,
          enabled: true,
          models: [],
          apiKey: "",
        },
      ],
      "",
    );
    expect(row.hasApiKey).toBe(true);
    await saveProviders({
      activeProviderId: "p1",
      providers: [
        {
          id: "p1",
          name: "ChatGPT",
          kind: "chatgpt",
          url: CHATGPT_BASE_URL,
          models: [{ id: "gpt-6.1-sol" }],
        },
      ],
    });
    const state = await loadPublicProviders();
    expect(state.providers.find((item) => item.id === "p1")?.hasApiKey).toBe(true);
  });

  test("an expiring token is refreshed once and the rotated refresh token is stored", async () => {
    fakeKeyring();
    await saveChatgptCredential("p1", credential({ expires: Date.now() - 1_000 }));
    const calls = [];
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      calls.push(urlText(url));
      expect(init.method).toBe("POST");
      expect(bodyText(init.body)).toContain("refresh_token=refresh-1");
      return new Response(
        JSON.stringify({
          access_token: "access-2",
          refresh_token: "refresh-2",
          expires_in: 3600,
          scope: "chatgpt.tokens.use.direct",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    try {
      const [left, right] = await Promise.all([chatgptAccessToken("p1"), chatgptAccessToken("p1")]);
      expect(left).toBe("access-2");
      expect(right).toBe("access-2");
      expect(calls).toHaveLength(1);
      expect(await readChatgptCredential("p1")).toMatchObject({
        access: "access-2",
        refresh: "refresh-2",
      });
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  test("a provider key from another kind does not count as a ChatGPT connection", async () => {
    fakeKeyring();
    const [row] = await publicProviders(
      [
        {
          id: "p1",
          name: "ChatGPT",
          kind: "chatgpt",
          thinkingStyle: "openai",
          url: CHATGPT_BASE_URL,
          enabled: true,
          models: [],
          apiKey: "",
          vault: "keyring",
        },
      ],
      "",
    );
    expect(row.hasApiKey).toBe(false);
  });

  test("a missing token asks to sign in", async () => {
    fakeKeyring();
    await expect(chatgptAccessToken("missing")).rejects.toThrow("ChatGPT не подключён");
  });

  test("generic resolution never returns the ChatGPT OAuth credential", async () => {
    fakeKeyring();
    await saveProviders({
      providers: [{ id: "p1", kind: "chatgpt", url: "https://example.invalid/v1" }],
    });
    await saveChatgptCredential("p1", credential());
    const resolved = await resolveOpenAIProvider({ providerId: "p1", fallback: {} });
    expect(resolved).toMatchObject({ kind: "chatgpt", url: CHATGPT_BASE_URL, apiKey: "" });
    await expect(quietChatModel()).rejects.toMatchObject({ status: 409 });
    await expect(quietChatModel(undefined, true)).resolves.toMatchObject({ provider: "p1" });
  });

  test("explicit consent permits background use and revocation takes effect for existing models", async () => {
    fakeKeyring();
    await saveProviders({
      providers: [{ id: "p1", kind: "chatgpt", url: CHATGPT_BASE_URL }],
    });
    await saveChatgptCredential("p1", credential());
    await expect(chatgptAccessToken("p1", true)).rejects.toMatchObject({ status: 409 });
    await expect(
      withRequestOrigin("lan", () => setChatgptBackgroundAllowed("p1", true)),
    ).rejects.toMatchObject({ status: 403 });
    await setChatgptBackgroundAllowed("p1", true);
    expect((await loadPublicProviders()).providers[0]?.backgroundAllowed).toBe(true);
    await expect(chatgptAccessToken("p1", true)).resolves.toBe("access-1");
    const { model } = await quietChatModel();
    await setChatgptBackgroundAllowed("p1", false);
    let sent = false;
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      sent = true;
      return new Response(null, { status: 500 });
    };
    try {
      await expect(generateProviderText({ model, prompt: "fixture" })).rejects.toThrow(
        "Фоновые запросы по подписке отключены",
      );
      expect(sent).toBe(false);
    } finally {
      globalThis.fetch = previousFetch;
    }
    await expect(chatgptAccessToken("p1")).resolves.toBe("access-1");
  });

  test("reauthorization refuses to overwrite the saved identity", async () => {
    fakeKeyring();
    await saveChatgptCredential("p1", credential({ subject: "original" }));
    const priorFetch = globalThis.fetch;
    globalThis.fetch = async () => Response.json({ models: [{ slug: "gpt-6.1-sol" }] });
    try {
      await expect(applyLogin("p1", credential({ subject: "different" }))).rejects.toMatchObject({
        status: 409,
      });
    } finally {
      globalThis.fetch = priorFetch;
    }
    expect(await readChatgptCredential("p1")).toMatchObject({ subject: "original" });
  });

  test("LAN and the active Hub require separate revocable personal access confirmations", async () => {
    fakeKeyring();
    await saveChatgptCredential("p1", credential());
    await expect(withRequestOrigin("lan", () => chatgptAccessToken("p1"))).rejects.toMatchObject({
      status: 403,
    });
    writeNetworkMode("lan");
    await expect(chatgptAccessToken("p1")).rejects.toMatchObject({ status: 403 });
    writeNetworkMode("local");
    await expect(chatgptAccessToken("p1")).resolves.toBe("access-1");
    const hub = { url: "https://hub.example.invalid", deviceId: "fixture" };
    const second = { url: "https://other-hub.example.invalid", deviceId: "fixture" };
    const selectHub = (activeUrl) =>
      writeFile(
        join(dataDir(), "hub.json"),
        JSON.stringify({
          activeUrl,
          connections: [hub, second].map((item) => ({ ...item, token: "fake" })),
        }),
      );
    await selectHub(hub.url);
    writeNetworkMode("lan");
    await expect(chatgptAccessToken("p1")).rejects.toMatchObject({ status: 403 });
    await setChatgptPersonalAccess("lan", true);
    await expect(chatgptAccessToken("p1")).rejects.toMatchObject({ status: 403 });
    await expect(setChatgptPersonalAccess("hub", true, second)).rejects.toMatchObject({
      status: 409,
    });
    await setChatgptPersonalAccess("hub", true, hub);
    for (const origin of ["local", "lan", "hub"])
      await expect(withRequestOrigin(origin, () => chatgptAccessToken("p1"))).resolves.toBe(
        "access-1",
      );
    await expect(
      withRequestOrigin("unknown", () => chatgptAccessToken("p1")),
    ).rejects.toMatchObject({
      status: 403,
    });
    await selectHub(second.url);
    await expect(chatgptAccessToken("p1")).rejects.toMatchObject({ status: 403 });
    await selectHub(null);
    await expect(withRequestOrigin("hub", () => chatgptAccessToken("p1"))).rejects.toMatchObject({
      status: 403,
    });
    await expect(withRequestOrigin("lan", () => chatgptAccessToken("p1"))).resolves.toBe(
      "access-1",
    );
    await setChatgptPersonalAccess("lan", false);
    await expect(chatgptAccessToken("p1")).rejects.toMatchObject({ status: 403 });
  });

  test("logout revokes the rotated token after a concurrent refresh", async () => {
    fakeKeyring();
    await saveChatgptCredential("p1", credential({ subject: "sub_1", expires: Date.now() - 1 }));
    const refreshing = Promise.withResolvers();
    const release = Promise.withResolvers();
    const priorFetch = globalThis.fetch;
    const revocations = [];
    globalThis.fetch = async (url, init) => {
      if (urlText(url) === CHATGPT_TOKEN_URL) {
        refreshing.resolve();
        await release.promise;
        return Response.json({ access_token: "access-2", refresh_token: "refresh-2" });
      }
      expect(urlText(url)).toBe(CHATGPT_REVOKE_URL);
      revocations.push(new URLSearchParams(init.body).get("token"));
      return new Response(null, { status: 200 });
    };
    try {
      const refresh = chatgptAccessToken("p1");
      await refreshing.promise;
      const logout = logoutChatgpt("p1");
      release.resolve();
      await expect(refresh).resolves.toBe("access-2");
      await expect(logout).resolves.toBe(true);
      expect(revocations).toEqual(["refresh-2"]);
      expect(await readChatgptCredential("p1")).toBeUndefined();
      expect(await readChatgptRegistration("p1")).toEqual({
        clientID: "oaiapp_test",
        subject: "sub_1",
      });
    } finally {
      globalThis.fetch = priorFetch;
    }
  });

  test("a hosted process and the server share the credential lock", async () => {
    fakeKeyring();
    await saveChatgptCredential("p1", credential());
    const lock = new URL("../modules/provider-chatgpt/credential-lock.ts", import.meta.url).href;
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import { once } from "node:events";
      import { withCredentialLock } from ${JSON.stringify(lock)};
      await withCredentialLock(async () => {
        process.stdin.resume();
        process.stdout.write("locked");
        await once(process.stdin, "end");
      });
    `,
      ],
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    const exited = once(child, "exit");
    try {
      const locked = await Promise.race([once(child.stdout, "data"), exited]);
      expect(String(locked[0])).toBe("locked");
      let readStarted = false;
      const request = chatgptAccessToken("p1").then((token) => {
        readStarted = true;
        return token;
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(readStarted).toBe(false);
      child.stdin.end();
      await expect(request).resolves.toBe("access-1");
    } finally {
      child.stdin.end();
      await exited;
    }
  });

  test("a request uses the Responses endpoint, the OAuth token and the Projector originator", async () => {
    fakeKeyring();
    await saveChatgptCredential("p1", credential());
    const previousFetch = globalThis.fetch;
    let request;
    globalThis.fetch = async (url, init) => {
      request = { url: urlText(url), init };
      const events = [
        {
          type: "response.created",
          response: { id: "resp_1", created_at: 1_700_000_000, model: "gpt-6.1-sol" },
        },
        {
          type: "response.output_item.added",
          output_index: 0,
          item: { type: "message", id: "msg_1" },
        },
        { type: "response.output_text.delta", output_index: 0, item_id: "msg_1", delta: "привет" },
        {
          type: "response.output_item.done",
          output_index: 0,
          item: { type: "message", id: "msg_1" },
        },
        {
          type: "response.completed",
          response: { usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 } },
        },
      ];
      const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    };
    try {
      const model = createChatModel(
        {
          id: "p1",
          name: "ChatGPT",
          kind: "chatgpt",
          thinkingStyle: "openai",
          url: CHATGPT_BASE_URL,
          model: "gpt-6.1-sol",
          modelName: "gpt-6.1-sol",
          apiKey: "",
        },
        "gpt-6.1-sol",
      );
      const result = await generateProviderText({
        model,
        system: "Answer briefly",
        prompt: "привет",
        maxRetries: 0,
        maxOutputTokens: 100,
        tools: {
          read_fixture: tool({
            description: "Read a fixture",
            inputSchema: jsonSchema({ type: "object", properties: {} }),
          }),
        },
      });
      expect(result.text).toBe("привет");
      expect(result.usage.totalTokens).toBe(5);
    } finally {
      globalThis.fetch = previousFetch;
    }
    expect(request.url).toBe(`${CHATGPT_BASE_URL}/responses`);
    const headers = new Headers(request.init.headers);
    expect(headers.get("authorization")).toBe("Bearer access-1");
    expect(headers.get("originator")).toBe("projector");
    const body = JSON.parse(bodyText(request.init.body));
    expect(body.model).toBe("gpt-6.1-sol");
    expect(body.store).toBe(false);
    expect(body.stream).toBe(true);
    expect(body.input[0].role).toBe("developer");
    expect(request.init.redirect).toBe("error");
    expect(body.max_output_tokens).toBeUndefined();
    expect(body.tools).toMatchObject([
      { type: "namespace", name: "projector", tools: [{ type: "function", name: "read_fixture" }] },
    ]);
  });

  test.each(["http", "sse"])(
    "the Responses adapter surfaces exhausted plan quota from %s without repeating",
    async (transport) => {
      fakeKeyring();
      await saveChatgptCredential("p1", credential());
      const priorFetch = globalThis.fetch;
      const error = { message: "Quota reached", code: CHATGPT_PLAN_LIMIT_CODE };
      let requests = 0;
      globalThis.fetch = async () => {
        requests++;
        if (transport === "http") return Response.json({ error }, { status: 429 });
        const failure = { type: "response.failed", sequence_number: 0, response: { error } };
        return new Response(`data: ${JSON.stringify(failure)}\n\n`, {
          headers: { "Content-Type": "text/event-stream" },
        });
      };
      try {
        const rejected = await generateProviderText({
          model: chatgptModel("p1", "gpt-6.1-sol"),
          prompt: "fixture",
        }).catch((error) => error);
        expect(failureFromError(rejected)).toMatchObject({
          code: CHATGPT_PLAN_LIMIT_CODE,
          retryable: false,
        });
        expect(requests).toBe(1);
      } finally {
        globalThis.fetch = priorFetch;
      }
    },
  );

  test("sign-in writes eligible models and preserves a concurrent settings save", async () => {
    fakeKeyring();
    const requested = Promise.withResolvers();
    const release = Promise.withResolvers();
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      expect(urlText(url)).toBe(`${CHATGPT_BASE_URL}/models`);
      requested.resolve();
      await release.promise;
      return new Response(
        JSON.stringify({
          data: [{ id: "gpt-6.1-sol" }, { id: "text-embedding-3-large" }, { id: "gpt-6.1-sol" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    try {
      const login = applyLogin("p2", credential());
      await requested.promise;
      await saveProviders({
        activeProviderId: "other",
        providers: [{ id: "other", kind: "custom", url: "http://localhost:8080/v1" }],
      });
      release.resolve();
      await login;
    } finally {
      globalThis.fetch = previousFetch;
    }
    const state = await loadPublicProviders();
    expect(state.activeProviderId).toBe("other");
    expect(state.providers.map(({ id }) => id)).toContain("other");
    const row = state.providers.find((item) => item.id === "p2");
    expect(row).toMatchObject({
      kind: "chatgpt",
      url: CHATGPT_BASE_URL,
      enabled: true,
      hasApiKey: true,
    });
    expect(row.models).toStrictEqual([
      { id: "gpt-6.1-sol", alias: "gpt-6.1-sol", contextTokens: 500_000 },
    ]);
  });

  test.each(["completed", "cancelled"])(
    "OAuth callback can be %s while listing models",
    async (outcome) => {
      fakeKeyring();
      const { publicKey, privateKey } = await signingKeys;
      const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "RS256", use: "sig" };
      let tokenRequest;
      const listed = Promise.withResolvers();
      const release = Promise.withResolvers();
      const previousFetch = globalThis.fetch;
      globalThis.fetch = async (url, init) => {
        const href = urlText(url);
        if (href === CHATGPT_JWKS_URL)
          return new Response(JSON.stringify({ keys: [jwk] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        if (href === CHATGPT_TOKEN_URL) {
          tokenRequest = init;
          return new Response(
            JSON.stringify({
              access_token: "access-callback",
              refresh_token: "refresh-callback",
              expires_in: 3600,
              scope:
                "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
              id_token: await new SignJWT({
                nonce: new URL(start.url).searchParams.get("nonce"),
                email: "person@example.com",
                "https://api.openai.com/auth": { chatgpt_account_id: "acct_1" },
              })
                .setProtectedHeader({ alg: "RS256", kid: "test" })
                .setIssuer(CHATGPT_ISSUER)
                .setAudience("oaiapp_callback")
                .setSubject("sub_1")
                .setExpirationTime("1h")
                .sign(privateKey),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (href === `${CHATGPT_BASE_URL}/models`) {
          listed.resolve();
          await release.promise;
          return new Response(JSON.stringify({ data: [{ id: "gpt-6.1-sol" }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        throw new Error(`unexpected fetch ${href}`);
      };
      const start = await beginChatgptLogin("p3");
      try {
        const authorize = new URL(start.url);
        const redirect = new URL(authorize.searchParams.get("redirect_uri"));
        const callback = new Promise((resolve, reject) => {
          httpGet(
            `${redirect}?code=code_1&state=${encodeURIComponent(authorize.searchParams.get("state"))}&client_id=oaiapp_callback`,
            (response) => {
              response.resume();
              response.on("end", resolve);
            },
          ).on("error", reject);
        });
        await Promise.race([listed.promise, callback]);
        if (outcome === "cancelled") cancelChatgptLogin(start.id);
        release.resolve();
        await callback;
        if (outcome === "cancelled") {
          expect(() => pollChatgptLogin(start.id)).toThrow("Вход не найден");
          expect(await readChatgptCredential("p3")).toBeUndefined();
          expect((await loadPublicProviders()).providers.some((item) => item.id === "p3")).toBe(
            false,
          );
          return;
        }
        expect(pollChatgptLogin(start.id)).toEqual({ status: "done", providerId: "p3" });
      } finally {
        cancelChatgptLogin(start.id);
        globalThis.fetch = previousFetch;
      }
      expect(bodyText(tokenRequest.body)).toContain("code_verifier=");
      expect(bodyText(tokenRequest.body)).toContain("client_id=oaiapp_callback");
      const state = await loadPublicProviders();
      const row = state.providers.find((item) => item.id === "p3");
      expect(row).toMatchObject({ kind: "chatgpt", hasApiKey: true });
      expect(row.models.map((item) => item.id)).toEqual(["gpt-6.1-sol"]);
      expect(await readChatgptCredential("p3")).toMatchObject({
        access: "access-callback",
        refresh: "refresh-callback",
        subject: "sub_1",
        email: "person@example.com",
      });
    },
  );

  test("sign-in starts on the loopback callback and can be cancelled", async () => {
    fakeKeyring();
    const start = await beginChatgptLogin("p1");
    try {
      const url = new URL(start.url);
      expect(url.searchParams.get("ext_agent_host_id")).toBeTruthy();
      expect(url.searchParams.get("redirect_uri")).toMatch(
        /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/,
      );
      expect(pollChatgptLogin(start.id).status).toBe("pending");
    } finally {
      cancelChatgptLogin(start.id);
    }
    expect(() => pollChatgptLogin(start.id)).toThrow("Вход не найден");
  });
});
