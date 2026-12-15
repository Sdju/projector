import { createServer } from "node:http";
import { once } from "node:events";
import { afterEach, expect, test, vi } from "vite-plus/test";

const hub = vi.hoisted(() => ({ url: "" }));
vi.mock("../modules/hub/hub.ts", () => ({
  hubRelayConnection: () => ({
    config: { url: hub.url, token: "device-token" },
    signal: new AbortController().signal,
  }),
}));

const { handleHubRelay } = await import("../modules/hub/relay.ts");

const servers = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function listen(handler) {
  const server = createServer(handler);
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

test("relay drops hop-by-hop headers and the ones Connection names from the Hub response", async () => {
  hub.url = await listen((_req, res) => {
    res.writeHead(200, {
      Connection: "keep-alive, X-Hub-Hop",
      "Keep-Alive": "timeout=77",
      "X-Hub-Hop": "1",
      "X-Kept": "1",
      "Set-Cookie": "hub=1",
      "Content-Type": "application/json",
    });
    res.end('{"ok":true}');
  });
  const local = await listen((req, res) => {
    if (!handleHubRelay(req, res, req.url)) res.writeHead(404).end();
  });

  const response = await fetch(`${local}/api/devices/dev-1/api/agent/runs`);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(response.headers.get("x-kept")).toBe("1");
  expect(response.headers.get("x-hub-hop")).toBeNull();
  expect(response.headers.get("keep-alive")).not.toBe("timeout=77");
  expect(response.headers.get("set-cookie")).toBeNull();
});
