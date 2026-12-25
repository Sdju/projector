import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { requestJson } from "../common/utilities/request-json.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("requestJson", () => {
  it("performs GET without body or Content-Type header and uses no-store cache", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true, items: [1, 2] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await requestJson("/api/agent/bots");

    expect(result).toEqual({ ok: true, items: [1, 2] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/agent/bots");
    expect(init.cache).toBe("no-store");
    expect(init.body).toBeUndefined();
    expect(init.headers).toBeUndefined();
  });

  it("serializes PUT json payload once and preserves custom headers", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ saved: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const payload = { name: "Bot", nested: { enabled: true } };
    const result = await requestJson("/api/agent/bots/b1", {
      method: "PUT",
      json: payload,
      headers: { "X-Request-Id": "req-42" },
    });

    expect(result).toEqual({ saved: true });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe("PUT");
    expect(init.body).toBe(JSON.stringify(payload));
    const headers = new Headers(init.headers);
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.get("X-Request-Id")).toBe("req-42");
  });

  it("does not double-encode pre-serialized string body and rejects json + body together", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const raw = JSON.stringify({ already: "encoded" });
    await requestJson("/api/agent/judge", { method: "PUT", body: raw });

    const [, init] = fetchMock.mock.calls[0];
    expect(init.body).toBe(raw);
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");

    await expect(
      requestJson("/api/agent/judge", { method: "PUT", json: { a: 1 }, body: raw }),
    ).rejects.toThrow(TypeError);
  });

  it("returns undefined on 204 No Content without parsing JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    );

    const result = await requestJson("/api/agent/bots/b1", { method: "DELETE" });
    expect(result).toBeUndefined();
  });

  it("throws with status 200 on invalid JSON in a 200 response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>not json</html>", { status: 200 })),
    );

    await expect(
      requestJson("/api/agent/bots", { fallbackError: "Боты недоступны" }),
    ).rejects.toMatchObject({
      message: "Боты недоступны",
      status: 200,
    });
  });

  it("throws server error message and attaches HTTP status on JSON error responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "Конфликт ревизии" }), {
            status: 409,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );

    await expect(
      requestJson("/api/agent/bot-groups/g1/messages", {
        method: "POST",
        json: { text: "hi" },
        fallbackError: "Общие чаты недоступны",
      }),
    ).rejects.toMatchObject({
      message: "Конфликт ревизии",
      status: 409,
    });
  });

  it("falls back to fallbackError and preserves HTTP status when error response is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Bad Gateway", { status: 502 })),
    );

    await expect(
      requestJson("/api/agent/routers", { fallbackError: "Роутеры недоступны" }),
    ).rejects.toMatchObject({
      message: "Роутеры недоступны",
      status: 502,
    });
  });

  it("forwards AbortSignal and propagates abort errors", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            reject(init.signal.reason ?? new DOMException("Aborted", "AbortError"));
          });
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const pending = requestJson("/api/agent/roles", { signal: controller.signal });
    controller.abort(new DOMException("Cancelled", "AbortError"));

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rewrites /api/* URLs through deviceUrl when running under a Hub device path", async () => {
    vi.stubGlobal("location", {
      pathname: "/devices/workstation-1/projects/demo",
      host: "hub.example.test",
    });
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ bots: [] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await requestJson("/api/agent/bots");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/devices/workstation-1/agent/bots");

    // Idempotent if already device-scoped
    await requestJson("/api/devices/workstation-1/agent/bots");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/devices/workstation-1/agent/bots");
  });

  it("supports minimal mock responses exposing only json()", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ roles: [] }),
      })),
    );

    await expect(requestJson("/api/agent/roles")).resolves.toEqual({ roles: [] });
  });
});
