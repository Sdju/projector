import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  fetchPage,
  htmlToText,
  isPrivateAddress,
} from "../modules/agents/projector/modules/tools/projector-web.ts";
import {
  configureWebSearch,
  storeSearchKey,
  webSearch,
  webSearchSettings,
} from "../modules/agents/projector/modules/tools/projector-web-search.ts";
import {
  exaApprovalMemory,
  guardWebFetch,
} from "../modules/agents/projector/modules/tools/projector-guard.ts";

let directory;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "projector-web-"));
  vi.stubEnv("XDG_DATA_HOME", directory);
  vi.stubEnv("PROJECTOR_SECRET_STORE", "file");
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe("agent web access", () => {
  it("tells local addresses from public ones", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.5",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
    ])
      expect(isPrivateAddress(address), address).toBe(true);
    for (const address of ["8.8.8.8", "172.32.0.1", "93.184.216.34", "2606:4700::1111"])
      expect(isPrivateAddress(address), address).toBe(false);
  });

  it("refuses to open pages on this machine, by address or by name", async () => {
    const hit = [];
    const local = createServer((_, res) => (hit.push(1), res.end("секрет")));
    await new Promise((done) => local.listen(0, "127.0.0.1", done));
    const { port } = local.address();
    try {
      await expect(fetchPage(`http://127.0.0.1:${port}/`)).rejects.toThrow(/локальной сети/);
      await expect(fetchPage(`http://localhost:${port}/`)).rejects.toThrow(/локальной сети/);
      await expect(fetchPage("file:///etc/passwd")).rejects.toThrow(/http/);
      expect(hit).toEqual([]);
    } finally {
      local.close();
    }
  });

  it("turns HTML into plain text", () => {
    const { title, text } = htmlToText(
      "<html><head><title>Тест &amp; проверка</title><style>p{}</style></head><body><script>alert(1)</script><h1>Заголовок</h1><p>Первый <b>абзац</b>&nbsp;&#33;</p><ul><li>раз</li><li>два</li></ul></body></html>",
    );
    expect(title).toBe("Тест & проверка");
    expect(text).toBe("Заголовок\nПервый абзац !\n- раз\n- два");
  });

  it("asks once per site and remembers the answer", async () => {
    const asked = [];
    const guard = {
      trusting: false,
      approve: async (request) => (asked.push(request.title), "always"),
    };
    await guardWebFetch(guard, "https://example.org/a");
    await guardWebFetch(guard, "https://example.org/b");
    await guardWebFetch(guard, "https://other.example/");
    expect(asked).toEqual(["Открыть страницу на example.org", "Открыть страницу на other.example"]);
    await guardWebFetch({ trusting: true }, "https://third.example/");
    await expect(
      guardWebFetch({ trusting: false, approve: async () => false }, "https://denied.example/"),
    ).rejects.toThrow();
  });

  it("keeps legacy Brave credentials and an explicit choice of Exa", async () => {
    await storeSearchKey("legacy");
    expect(await webSearchSettings()).toMatchObject({ provider: "brave", hasKey: true });
    await configureWebSearch({ provider: "exa" });
    expect(await webSearchSettings()).toEqual({ provider: "exa", hasKey: true, url: "" });
  });

  it("requires consent before contacting Exa and scopes remembered approval to the project", async () => {
    expect((await webSearchSettings()).provider).toBe("exa");
    const calls = [];
    const remote = vi.fn(async (url, init) => {
      expect(String(url)).toBe("https://mcp.exa.ai/mcp?tools=web_search_exa");
      const { method, params, id } = JSON.parse(init.body);
      if (method === "notifications/initialized") return new Response(null, { status: 202 });
      if (method === "tools/call") calls.push(params);
      const result =
        method === "initialize"
          ? {
              protocolVersion: params.protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: "test", version: "1" },
            }
          : {
              content: [
                {
                  type: "text",
                  text:
                    "Title: Test\nURL: https://example.org/\nPublished: N/A\nAuthor: A\nHighlights:\n" +
                    "x".repeat(2000) +
                    "\nTitle: Invalid\nURL: javascript:void(0)\nTitle: Two\nURL: https://example.com/\nText: Second",
                },
              ],
            };
      return Response.json({ jsonrpc: "2.0", id, result });
    });
    vi.stubGlobal("fetch", remote);
    const approve = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce("always")
      .mockResolvedValue(false);
    const guard = { cwd: "/project", trusting: false, approve };
    await expect(webSearch("test", 1, undefined, guard)).rejects.toThrow();
    expect(remote).not.toHaveBeenCalled();
    expect(approve.mock.calls[0][0]).toMatchObject({ tool: "web_search", detail: "test" });
    expect(await webSearch("test", 1, undefined, guard)).toEqual([
      { title: "Test", url: "https://example.org/", snippet: "x".repeat(1200) },
    ]);
    expect(calls[0]).toMatchObject({
      name: "web_search_exa",
      arguments: { query: "test", numResults: 1 },
    });
    expect(await webSearch("again", 3, undefined, guard)).toHaveLength(2);
    expect(approve).toHaveBeenCalledTimes(2);
    await expect(webSearch("other", 1, undefined, { ...guard, cwd: "/other" })).rejects.toThrow();
    expect(calls).toHaveLength(2);
  });

  it("remembers Exa approval across hosted runners only for this project and server", async () => {
    const { createRun } = await import("../modules/agent/agent-runs.ts");
    const { runHostedAgent } = await import("../modules/agent/hosted-run.ts");
    const { completeCommandRequest } = await import("../modules/agent/command-bridge.ts");
    const { resetHotState } = await import("../modules/hot-state/index.ts");
    const cwd = directory;
    const runner = join(cwd, "search.mjs");
    const hosted = new URL("../modules/agent/hosted-runner.ts", import.meta.url);
    const guard = new URL(
      "../modules/agents/projector/modules/tools/projector-guard.ts",
      import.meta.url,
    );
    await writeFile(
      runner,
      `
      import { runHostedRunner } from "${hosted}";
      import { guardExaSearch } from "${guard}";
      runHostedRunner(async options => {
        await guardExaSearch(options, "test");
        options.emit("done", {});
      });
    `,
    );
    const prompts = [];
    async function turn(projectId, always) {
      const record = {
        backend: "projector",
        projectId,
        cwd,
        message: "hi",
        history: [],
        approvals: true,
      };
      const id = await createRun(record);
      const events = [];
      await runHostedAgent(
        {
          ...record,
          emit(event, data) {
            if (event === "permission-request") {
              prompts.push(projectId);
              completeCommandRequest(data.id, { output: { allow: true, always } });
            } else events.push({ event, data });
          },
        },
        { id, attach: false },
        {
          runner,
          cwd,
          env: process.env,
          approvalMemory: (request) => exaApprovalMemory(record, request),
        },
      );
      expect(events).toContainEqual({ event: "done", data: {} });
    }
    await turn("one", true);
    await turn("one", false);
    await turn("two", false);
    await turn("two", false);
    expect(prompts).toEqual(["one", "two", "two"]);
    resetHotState("projectorExaApprovals");
    await turn("one", false);
    expect(prompts.at(-1)).toBe("one");
  }, 30000);

  it("reports Exa throttling without a fallback or a retry", async () => {
    const remote = vi.fn(async () => new Response("Too many requests", { status: 429 }));
    vi.stubGlobal("fetch", remote);
    await expect(
      webSearch("test", 1, undefined, { trusting: false, approve: async () => true }),
    ).rejects.toThrow(/лимит Exa/);
    expect(remote).toHaveBeenCalledTimes(1);
  });

  it("searches through SearXNG and keeps the Brave key out of the settings", async () => {
    const seen = [];
    const searx = createServer((req, res) => {
      seen.push(req.url);
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          results: [
            { title: "Один", url: "https://a.example", content: "первый" },
            { title: "Два", url: "https://b.example", content: "второй" },
          ],
        }),
      );
    });
    await new Promise((done) => searx.listen(0, "127.0.0.1", done));
    const { port } = searx.address();
    try {
      await configureWebSearch({ provider: "brave" });
      await expect(webSearch("что-то")).rejects.toThrow(/Brave/);
      await expect(configureWebSearch({ provider: "searxng", url: "ftp://x" })).rejects.toThrow();
      await configureWebSearch({ provider: "searxng", url: `http://127.0.0.1:${port}/` });
      const results = await webSearch("тест запроса", 1);
      expect(results).toEqual([{ title: "Один", url: "https://a.example", snippet: "первый" }]);
      expect(seen[0]).toContain("q=%D1%82%D0%B5%D1%81%D1%82");
      expect(seen[0]).toContain("format=json");

      await storeSearchKey("brave-key");
      expect(await webSearchSettings()).toEqual({
        provider: "searxng",
        url: `http://127.0.0.1:${port}`,
        hasKey: true,
      });
      await configureWebSearch({ provider: "brave", url: "", apiKey: null });
      expect((await webSearchSettings()).hasKey).toBe(false);
    } finally {
      searx.close();
    }
  });
});
