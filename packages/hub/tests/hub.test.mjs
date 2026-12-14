import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, get, request } from "node:http";
import { once } from "node:events";
import { WebSocketServer, WebSocket } from "ws";
import { hubReturnPath } from "../../core/modules/hub/index.ts";
import { DEVICE_BROWSER_CONTEXT, proxySuffix, proxyUrl } from "../../core/modules/browser/index.ts";
import {
  attachBrowserProxy,
  handleProxyApiUpgrade,
  handleProxyHost,
  proxyKey,
} from "../../server/modules/browser/index.ts";
import { createRouteDispatcher } from "../../server/modules/transport/index.ts";
import { routes as browserRoutes } from "../../server/routes/api/browser.ts";
import { HubAccess } from "../modules/access/index.ts";
import { createHub } from "../modules/gateway/index.ts";
import { connectHub } from "../../server/modules/hub/connector.ts";
import {
  attachHubRelay,
  bindHub,
  configureHub,
  handleHubRelay,
  hubPresence,
  hubStatus,
  publishHubActivity,
} from "../../server/modules/hub/index.ts";
import { resetHubPresence } from "../../server/modules/hub/presence.ts";
import { attachSse } from "../../server/modules/events/index.ts";
import { accessAllowed, authorizeHttp, isLocalRequest } from "../../server/modules/access/index.ts";
import { deviceUrl, deviceBase } from "../../client/common/utilities/device-url.ts";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const cleanups = [];
const until = async (check, timeoutMs = 8000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("condition not met in time");
};
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const close of cleanups.splice(0).reverse()) await close();
  resetHubPresence();
});
function cookies(response) {
  const list =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : Array.isArray(response.headers["Set-Cookie"])
        ? response.headers["Set-Cookie"]
        : response.headers["Set-Cookie"]
          ? [response.headers["Set-Cookie"]]
          : [];
  return list
    .map((item) => item.split(";")[0])
    .filter(Boolean)
    .join("; ");
}
function mockRes() {
  return {
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    writeHead() {
      return this;
    },
    end() {},
  };
}
async function dataDir() {
  const dir = await mkdtemp(join(tmpdir(), "projector-hub-data-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
async function setup({ connector = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), "projector-hub-"));
  cleanups.push(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await writeFile(join(root, "index.html"), "<title>Hub owns this interface</title>");
  await writeFile(join(root, "hub.html"), '<title>Projector Hub shell</title><div id="app"></div>');
  // Reserve the final origin before accepting device connections.
  const hub = createHub({
    origin: "http://localhost:1",
    password: "browser-secret",
    deviceToken: "device-secret",
    staticRoot: root,
    dataDir: root,
  });
  await new Promise((resolve) => hub.server.listen(0, "127.0.0.1", resolve));
  const port = hub.server.address().port;
  hub.close();
  const origin = `http://localhost:${port}`;
  const active = createHub({
    origin,
    password: "browser-secret",
    deviceToken: "device-secret",
    staticRoot: root,
    dataDir: root,
  });
  await new Promise((resolve) => active.server.listen(port, "127.0.0.1", resolve));
  cleanups.push(() => active.close());
  let sequence = 0;
  const dispatchBrowser = createRouteDispatcher(browserRoutes);
  const stop = connector
    ? connectHub(
        { url: origin, deviceId: "desk", token: "device-secret" },
        {
          async handle(req, res) {
            if (req.url.startsWith("/api/browser/")) {
              const url = new URL(req.url, origin);
              if (await dispatchBrowser({ req, res, path: url.pathname, url, method: req.method }))
                return;
            }
            if (!accessAllowed(req, false)) {
              res.writeHead(403).end();
              return;
            }
            if (req.url === "/api/local-only") {
              res.writeHead(isLocalRequest(req) ? 200 : 403).end();
              return;
            }
            if (req.url === "/api/events") {
              res.writeHead(200, { "Content-Type": "text/event-stream" });
              res.write("data: first\n\n");
              const timer = setTimeout(() => res.end("data: second\n\n"), 200);
              res.once("close", () => clearTimeout(timer));
              return;
            }
            if (req.url === "/api/hub-events") {
              attachSse(req, res);
              return;
            }
            if (req.url === "/api/upload") {
              let bytes = 0;
              req.on("data", (chunk) => (bytes += chunk.length));
              req.on("end", () => res.end(String(bytes)));
              return;
            }
            if (req.url === "/api/large") {
              // The history API writes a whole chat as one JSON chunk, far above the tunnel frame.
              const body = JSON.stringify({ data: "x".repeat(2 * 1024 * 1024) });
              res.writeHead(200, {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(body),
              });
              res.end(body);
              return;
            }
            res.setHeader("Content-Type", "application/json");
            res.end(
              JSON.stringify({
                path: req.url,
                local: isLocalRequest(req),
                sequence: ++sequence,
                forwarded: req.headers["x-forwarded-for"] ?? null,
                cookie: req.headers.cookie ?? null,
              }),
            );
          },
          attach(server) {
            const sockets = new WebSocketServer({ noServer: true });
            server.on("upgrade", (req, socket, head) => {
              if (handleProxyApiUpgrade(req, socket, head)) return;
              if (!accessAllowed(req, true)) {
                socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
                return;
              }
              sockets.handleUpgrade(req, socket, head, (ws) =>
                ws.on("message", (data) => ws.send(data)),
              );
            });
            return () => {
              for (const ws of sockets.clients) ws.terminate();
              sockets.close();
            };
          },
        },
        () => {},
      )
    : undefined;
  if (stop) cleanups.push(stop);
  const login = await fetch(`${origin}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: origin },
    body: "password=browser-secret",
    redirect: "manual",
  });
  const cookie = cookies(login);
  expect(cookie).toMatch(/projector_hub=/);
  expect(cookie).toMatch(/projector_hub_rt=/);
  if (!stop) return { origin, cookie, hub: active, root, port, stop };
  for (let i = 0; i < 100; i++) {
    const list = await fetch(`${origin}/api/hub/devices`, { headers: { Cookie: cookie } }).then(
      (res) => res.json(),
    );
    if (list.devices.length) return { origin, cookie, hub: active, root, port, stop };
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Connector did not register");
}

describe("Hub reverse connection", () => {
  test("serves its own UI, authenticates and routes to a remote-context device", async () => {
    const { origin, cookie } = await setup();
    expect((await fetch(`${origin}/api/devices/desk/projects`)).status).toBe(401);
    await expect(
      (await fetch(`${origin}/devices/desk/`, { headers: { Cookie: cookie } })).text(),
    ).resolves.toContain("Hub owns this interface");
    const response = await fetch(`${origin}/api/devices/desk/projects?path=a%2Fb`, {
      headers: { Cookie: cookie, "X-Forwarded-For": "127.0.0.1" },
    });
    expect(await response.json()).toMatchObject({
      path: "/api/projects?path=a%2Fb",
      local: false,
      forwarded: null,
      cookie: null,
    });
    expect(
      (await fetch(`${origin}/api/devices/desk/local-only`, { headers: { Cookie: cookie } }))
        .status,
    ).toBe(403);
    expect(
      (
        await fetch(`${origin}/api/devices/desk/projects`, {
          headers: { Cookie: cookie, Origin: "https://evil.example" },
        })
      ).status,
    ).toBe(403);
    expect(
      (await fetch(`${origin}/api/devices/missing/projects`, { headers: { Cookie: cookie } }))
        .status,
    ).toBe(503);
  });
  test("pseudo-browser reaches the selected device LAN through its proxy nonce", async () => {
    const { origin, root, cookie } = await setup();
    const sessionPath = "/api/devices/desk/browser/session";
    const directSession = await fetch(origin + sessionPath, { headers: { Cookie: cookie } });
    expect((await directSession.json()).isolatedOrigin).toBe(false);
    const lan = createServer((req, res) => {
      if (req.url === "/spa-entry") {
        res.writeHead(302, { Location: "/spa" }).end();
        return;
      }
      if (req.url === "/cross-lan") {
        res.writeHead(302, { Location: `http://localhost:${lan.address().port}/spa` }).end();
        return;
      }
      if (req.url === "/assets/site.css") {
        res.writeHead(200, { "Content-Type": "text/css" });
        res.end('body { color: rgb(17, 34, 51); background-image: url("/assets/background.png") }');
        return;
      }
      if (req.url === "/assets/page.js") {
        res.writeHead(200, { "Content-Type": "text/javascript" });
        res.end('parent.postMessage(getComputedStyle(document.body).color, "*")');
        return;
      }
      if (req.url === "/spa") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end('<title>SPA</title><script type="module" src="/assets/spa.js"></script>');
        return;
      }
      if (req.url === "/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
        res.write("data: sse-ok\n\n");
        req.on("close", () => res.end());
        return;
      }
      if (req.url === "/assets/spa.js") {
        res.writeHead(200, { "Content-Type": "text/javascript" });
        res.end(`const initialPath = location.pathname;
          localStorage.setItem("nav", initialPath);
          history.pushState({}, "", "/spa/next");
          const req = await fetch("/submit", { method: "POST", headers: { Authorization: "Bearer fixture" } });
          const sse = await new Promise((resolve, reject) => {
            const es = new EventSource("/events");
            es.onmessage = (event) => { es.close(); resolve(event.data); };
            es.onerror = () => { es.close(); reject(new Error("sse")); };
          });
          const ws = await new Promise((resolve, reject) => {
            const socket = new WebSocket("/ws");
            socket.onopen = () => socket.send("hello-ws");
            socket.onmessage = (event) => { socket.close(); resolve(event.data); };
            socket.onerror = () => reject(new Error("ws"));
          });
          let isolated = false;
          try { void parent.document; } catch { isolated = true; }
          parent.postMessage(JSON.stringify({ initialPath, path: location.pathname,
            saved: localStorage.getItem("nav"), post: req.status, sse, ws, isolated }), "*");`);
        return;
      }
      if (req.url === "/submit") {
        res
          .writeHead(
            req.method === "POST" &&
              req.headers.authorization === "Bearer fixture" &&
              req.headers.origin === `http://127.0.0.1:${lan.address().port}`
              ? 204
              : 403,
          )
          .end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(
        `<html><head><link rel="stylesheet" href="/assets/site.css"></head>
        <body>device LAN <a href="http://cdn.test/a.png">external</a>
        <script type="module" src="assets/page.js"></script></body></html>`,
      );
    });
    const lanSockets = new WebSocketServer({ noServer: true });
    lan.on("upgrade", (req, socket, head) => {
      if (req.url !== "/ws" || req.headers.origin !== `http://127.0.0.1:${lan.address().port}`) {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return;
      }
      lanSockets.handleUpgrade(req, socket, head, (ws) =>
        ws.on("message", (data) =>
          ws.send(`echo:${Buffer.isBuffer(data) ? data.toString("utf8") : ""}`),
        ),
      );
    });
    await new Promise((resolve) => lan.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => {
      lanSockets.close();
      lan.closeAllConnections();
      lan.close();
    });
    const target = `http://127.0.0.1:${lan.address().port}`;
    const proxied = (path) =>
      proxyUrl(target + path, proxySuffix(proxyKey()), "/api/devices/desk/browser/proxy");
    const path = proxied("/dashboard");
    const navigation = await new Promise((resolve, reject) => {
      get(`${origin}${path}`, { headers: { "Sec-Fetch-Mode": "navigate" } }, (res) => {
        res.resume();
        resolve(res);
      }).on("error", reject);
    });
    expect(navigation.statusCode).toBe(307);
    const scopedPath = navigation.headers.location;
    const response = await fetch(`${origin}${scopedPath}`);
    expect(response.status).toBe(200);
    expect(scopedPath).not.toBe(path);
    const assetPath = "/assets/site.css";
    const scopedBase = scopedPath.slice(0, -"/dashboard".length);
    const html = await response.text();
    expect(html).toContain("device LAN");
    expect(html).toContain(
      `href="/api/devices/desk/browser/proxy/cdn.test.h.${proxySuffix(proxyKey())}/a.png"`,
    );
    expect(html).toContain(`href="${scopedBase}${assetPath}"`);
    const css = await fetch(`${origin}${scopedBase}${assetPath}`, {
      headers: { Origin: "null", "Sec-Fetch-Site": "cross-site" },
    });
    expect(css.status).toBe(200);
    expect(css.headers.get("Access-Control-Allow-Origin")).toBe("null");
    expect(await css.text()).toContain(`url("${scopedBase}/assets/background.png")`);
    expect(
      (await fetch(`${origin}${proxied(assetPath)}`, { headers: { Origin: "null" } })).status,
    ).toBe(403);
    const publicReferer = proxyUrl(
      "https://public.example/",
      proxySuffix(proxyKey()),
      "/api/devices/desk/browser/proxy",
    );
    expect(
      (
        await fetch(`${origin}${path}`, {
          headers: { Referer: `${origin}${publicReferer}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (await fetch(`${origin}${path}`, { headers: { "Sec-Fetch-Site": "cross-site" } })).status,
    ).toBe(403);
    expect((await fetch(`${origin}${scopedPath}`, { method: "POST" })).status).toBe(403);
    expect(
      (await fetch(`${origin}${scopedPath}`, { method: "POST", headers: { Origin: "null" } }))
        .status,
    ).toBe(403);
    expect((await fetch(`${origin}/api/devices/desk/browser/proxy/invalid-host/path`)).status).toBe(
      404,
    );
    expect(
      (await fetch(`${origin}${scopedPath}`, { headers: { Referer: `${origin}${publicReferer}` } }))
        .status,
    ).toBe(403);
    expect((await fetch(`${origin}${scopedPath.replace("127.0.0.1.", "localhost.")}`)).status).toBe(
      404,
    );
    const wrongKey = path.replace(proxyKey(), "0000000000000000");
    expect((await fetch(`${origin}${wrongKey}`)).status).toBe(404);

    if (chromium) {
      configureHub({ url: origin, deviceId: "laptop", token: "device-secret" });
      const stop = bindHub({ handle: (_req, res) => res.end(), attach: () => () => {} });
      cleanups.push(() => {
        stop();
        configureHub(null);
      });
      await until(() => hubStatus().relay);
      const local = createServer(async (req, res) => {
        if (await handleProxyHost(req, res)) return;
        if (!authorizeHttp(req, res) || handleHubRelay(req, res, req.url)) return;
        const isolated = req.url === "/isolated";
        const source = isolated
          ? proxyUrl(target + "/spa-entry", proxySuffix(proxyKey(), local.address().port, "desk"))
          : path;
        const sandbox = "allow-scripts allow-forms allow-popups allow-modals";
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(`<p id="result">WAITING</p><script>
          addEventListener("message", (event) => {
            if (typeof event.data === "string") document.querySelector("#result").textContent = event.data;
          });
        </script><iframe sandbox="${isolated ? sandbox + " allow-same-origin" : sandbox}"
          referrerpolicy="${isolated ? "origin" : "no-referrer"}" src="${source}"></iframe>`);
      });
      const detachProxy = attachBrowserProxy(local);
      await new Promise((resolve) => local.listen(0, "127.0.0.1", resolve));
      cleanups.push(() => {
        detachProxy();
        local.closeAllConnections();
        local.close();
      });
      const browser = await createChromium(root);
      cleanups.push(browser.close);
      expect(await browser.result(`http://127.0.0.1:${local.address().port}/`)).toBe(
        "rgb(17, 34, 51)",
      );
      const port = local.address().port;
      const relaySession = await fetch(`http://127.0.0.1:${port}${sessionPath}`);
      expect((await relaySession.json()).isolatedOrigin).toBe(true);
      expect(JSON.parse(await browser.result(`http://127.0.0.1:${port}/isolated`))).toEqual({
        initialPath: "/spa",
        path: "/spa/next",
        saved: "/spa",
        post: 204,
        sse: "sse-ok",
        ws: "echo:hello-ws",
        isolated: true,
      });
      const isolatedHost = new URL(proxyUrl(target, proxySuffix(proxyKey(), port, "desk"))).host;
      const denied = await new Promise((resolve, reject) => {
        get(
          `http://127.0.0.1:${port}/spa`,
          {
            headers: { Host: isolatedHost, "Sec-Fetch-Site": "cross-site" },
          },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        ).on("error", reject);
      });
      expect(denied).toBe(403);
      expect(
        (
          await fetch(`${origin}/api/devices/desk/browser/proxy/${isolatedHost}/spa`, {
            headers: { [DEVICE_BROWSER_CONTEXT]: '{"entry":true}' },
          })
        ).status,
      ).toBe(403);
      const relayReq = (urlPath, headers, method = "GET") =>
        new Promise((resolve, reject) => {
          const req = request(`http://127.0.0.1:${port}${urlPath}`, { method, headers }, (res) => {
            res.resume();
            resolve(res.statusCode);
          });
          req.on("error", reject);
          req.end();
        });
      // Cross-origin redirect to another LAN host is blocked in isolated mode.
      expect(
        await relayReq("/cross-lan", {
          Host: isolatedHost,
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Site": "none",
        }),
      ).toBe(403);
      // Relay rejects foreign device Origin and mutating requests without same-device Origin.
      const otherDeviceOrigin = `http://${new URL(proxyUrl(target, proxySuffix(proxyKey(), port, "laptop"))).host}`;
      expect(await relayReq("/spa", { Host: isolatedHost, Origin: otherDeviceOrigin })).toBe(403);
      expect(await relayReq("/submit", { Host: isolatedHost }, "POST")).toBe(403);
      // Invalid browser context JSON on device API returns 400.
      expect(
        (
          await fetch(`${origin}/api/devices/desk/browser/proxy/${isolatedHost}/spa`, {
            headers: {
              "x-projector-hub-relay": "device-secret",
              [DEVICE_BROWSER_CONTEXT]: "not-json",
            },
          })
        ).status,
      ).toBe(400);
      // WebSocket relay rejects missing Origin and foreign device Origin.
      const wsStatus = (url, headers) =>
        new Promise((resolve) => {
          const ws = new WebSocket(url, { headers });
          ws.on("unexpected-response", (_req, res) => {
            resolve(res.statusCode);
            res.resume();
            ws.terminate();
          });
          ws.on("error", () => {});
        });
      expect(await wsStatus(`ws://127.0.0.1:${port}/ws`, { Host: isolatedHost })).toBe(403);
      expect(
        await wsStatus(`ws://127.0.0.1:${port}/ws`, {
          Host: isolatedHost,
          Origin: otherDeviceOrigin,
        }),
      ).toBe(403);
      expect(
        await wsStatus(`${origin.replace("http", "ws")}/api/devices/desk/browser/proxy/bad/ws`, {
          Origin: origin,
          Cookie: cookie,
        }),
      ).toBe(404);
    }
    // Logout revokes unauthenticated browser proxy access on Hub.
    await fetch(`${origin}/api/hub/session`, { method: "DELETE", headers: { Cookie: cookie } });
    expect((await fetch(`${origin}${scopedPath}`)).status).toBe(401);
  });
  test("streams SSE before completion, transfers binary bodies and upgrades WebSocket", async () => {
    const { origin, cookie } = await setup();
    const response = await fetch(`${origin}/api/devices/desk/events`, {
      headers: { Cookie: cookie },
    });
    const reader = response.body.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: first\n\n");
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: second\n\n");
    await reader.cancel();
    const upload = await fetch(`${origin}/api/devices/desk/upload`, {
      method: "PUT",
      headers: { Cookie: cookie },
      body: Buffer.alloc(2 * 1024 * 1024, 0xa5),
    });
    expect(await upload.text()).toBe(String(2 * 1024 * 1024));
    const large = await fetch(`${origin}/api/devices/desk/large`, { headers: { Cookie: cookie } });
    expect(large.status).toBe(200);
    expect((await large.json()).data).toHaveLength(2 * 1024 * 1024);
    const ws = new WebSocket(`${origin.replace("http", "ws")}/api/devices/desk/terminal/socket`, {
      headers: { Cookie: cookie, Origin: origin },
    });
    cleanups.push(() => ws.terminate());
    await once(ws, "open");
    const message = once(ws, "message");
    ws.send("hello terminal");
    expect((await message)[0].toString()).toBe("hello terminal");
    ws.close();
    await once(ws, "close");
  });
  test("relays HTTP, events and terminal sockets from the local Projector origin", async () => {
    const { origin } = await setup();
    configureHub({ url: origin, deviceId: "laptop", token: "device-secret" });
    const stop = bindHub({ handle: (_req, res) => res.end(), attach: () => () => {} });
    cleanups.push(() => {
      stop();
      configureHub(null);
    });
    await until(() => hubStatus().relay);
    const local = createServer((req, res) => {
      if (!handleHubRelay(req, res, new URL(req.url, "http://localhost").pathname))
        res.writeHead(404).end();
    });
    const detach = attachHubRelay(local);
    cleanups.push(() => {
      detach();
      local.closeAllConnections();
      local.close();
    });
    await new Promise((resolve) => local.listen(0, "127.0.0.1", resolve));
    const localOrigin = `http://127.0.0.1:${local.address().port}`;
    const api = `${localOrigin}/api/devices/desk`;
    const projects = await fetch(`${api}/projects?path=a%2Fb`, {
      headers: { Cookie: "local-session=private", Authorization: "Bearer local-password" },
    });
    expect(await projects.json()).toMatchObject({
      path: "/api/projects?path=a%2Fb",
      local: false,
      cookie: null,
    });
    expect(
      (await fetch(`${api}/projects`, { headers: { Origin: "https://other.example" } })).status,
    ).toBe(403);
    expect((await fetch(`${api}/upload`, { method: "POST", body: "hello" })).status).toBe(403);
    const upload = await fetch(`${api}/upload`, {
      method: "POST",
      headers: { Origin: localOrigin },
      body: "hello",
    });
    expect(await upload.text()).toBe("5");
    const events = await fetch(`${api}/events`);
    expect(await events.text()).toContain("data: second");
    const ws = new WebSocket(`${api.replace("http", "ws")}/terminal/socket`, {
      headers: { Origin: localOrigin },
    });
    cleanups.push(() => ws.terminate());
    await once(ws, "open");
    const message = once(ws, "message");
    ws.send("terminal");
    expect((await message)[0].toString()).toBe("terminal");
    ws.close();
    await once(ws, "close");
  });

  test("rejects wrong connector credentials and reports disconnect", async () => {
    const { origin, cookie, stop } = await setup();
    const ws = new WebSocket(
      `${origin.replace("http", "ws")}/api/hub/connect?device=intruder&protocol=1`,
      { headers: { Authorization: "Bearer wrong" } },
    );
    expect(
      await new Promise((resolve) => {
        ws.on("unexpected-response", (_req, res) => {
          resolve(res.statusCode);
          res.resume();
          ws.terminate();
        });
        ws.on("error", () => {});
      }),
    ).toBe(401);
    stop();
    for (let i = 0; i < 100; i++) {
      const list = await fetch(`${origin}/api/hub/devices`, { headers: { Cookie: cookie } }).then(
        (res) => res.json(),
      );
      if (list.devices.every((device) => !device.online)) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(
      (await fetch(`${origin}/api/devices/desk/projects`, { headers: { Cookie: cookie } })).status,
    ).toBe(503);
  });
  test("pushes the device list and activity over the control channel", async () => {
    const { origin, cookie } = await setup({ connector: false });
    const connect = async (device) => {
      const ws = new WebSocket(
        `${origin.replace("http", "ws")}/api/hub/connect?device=${device}&protocol=1`,
        { headers: { Authorization: "Bearer device-secret" } },
      );
      const messages = [];
      ws.on("message", (data) => {
        if (Buffer.isBuffer(data)) messages.push(JSON.parse(data.toString()));
      });
      ws.on("error", () => {});
      cleanups.push(() => ws.terminate());
      await once(ws, "open");
      await until(() => messages.some((message) => message.type === "ready"));
      return { ws, messages };
    };
    const desk = await connect("desk");
    const laptop = await connect("laptop");
    await until(() =>
      desk.messages.some((message) => message.event === "devices" && message.devices.length === 2),
    );
    laptop.ws.send(JSON.stringify({ type: "activity", at: 42 }));
    const activity = await until(() =>
      desk.messages.find((message) => message.event === "activity"),
    );
    expect(activity).toMatchObject({ deviceId: "laptop", at: 42 });
    const presence = await fetch(`${origin}/api/hub/devices`, {
      headers: { Cookie: cookie },
    }).then((response) => response.json());
    expect(presence.activity).toMatchObject({ laptop: 42 });
    // The sender already knows its own jobs: no echo.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(laptop.messages.some((message) => message.event === "activity")).toBe(false);
    const closed = once(laptop.ws, "close");
    laptop.ws.close();
    await closed;
    await until(() =>
      desk.messages.some(
        (message) =>
          message.event === "devices" &&
          message.devices.some((device) => device.id === "laptop" && !device.online),
      ),
    );
  });
  test("the connector keeps a local roster and remote activity for its pages", async () => {
    resetHubPresence();
    const { origin } = await setup();
    const laptop = new WebSocket(
      `${origin.replace("http", "ws")}/api/hub/connect?device=laptop&protocol=1`,
      { headers: { Authorization: "Bearer device-secret" } },
    );
    laptop.on("error", () => {});
    cleanups.push(() => laptop.terminate());
    await once(laptop, "open");
    await until(() =>
      hubPresence().devices.some((device) => device.id === "laptop" && device.online),
    );
    laptop.send(JSON.stringify({ type: "activity", at: 42 }));
    await until(() => hubPresence().activity.laptop === 42);
    const closed = once(laptop, "close");
    laptop.close();
    await closed;
    await until(() =>
      hubPresence().devices.some((device) => device.id === "laptop" && !device.online),
    );
  });
  test("a device passes Hub events to its pages over SSE", async () => {
    const { origin, cookie } = await setup();
    const response = await fetch(`${origin}/api/devices/desk/hub-events`, {
      headers: { Cookie: cookie },
    });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const laptop = new WebSocket(
      `${origin.replace("http", "ws")}/api/hub/connect?device=laptop&protocol=1`,
      { headers: { Authorization: "Bearer device-secret" } },
    );
    laptop.on("error", () => {});
    cleanups.push(() => laptop.terminate());
    await once(laptop, "open");
    while (!text.includes("hub-devices")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    expect(text).toContain("event: hub-devices");
    expect(text).toContain('"laptop"');
    await reader.cancel();
    laptop.close();
  });
  test("a device reports its own activity to the Hub", async () => {
    const { origin } = await setup();
    const messages = [];
    const laptop = new WebSocket(
      `${origin.replace("http", "ws")}/api/hub/connect?device=laptop&protocol=1`,
      { headers: { Authorization: "Bearer device-secret" } },
    );
    laptop.on("message", (data) => {
      if (Buffer.isBuffer(data)) messages.push(JSON.parse(data.toString()));
    });
    laptop.on("error", () => {});
    cleanups.push(() => laptop.terminate());
    await once(laptop, "open");
    await until(() => messages.some((message) => message.type === "ready"));
    publishHubActivity();
    await until(() =>
      messages.some((message) => message.event === "activity" && message.deviceId === "desk"),
    );
  });
});

test("device transport isolates page URLs and preserves local/external requests", () => {
  vi.stubGlobal("location", new URL("https://hub.example/devices/desk/projects/demo"));
  expect(deviceBase()).toBe("/devices/desk");
  expect(deviceUrl("/api/projects?x=1")).toBe("/api/devices/desk/projects?x=1");
  expect(deviceUrl("wss://hub.example/api/terminal/control")).toBe(
    "wss://hub.example/api/devices/desk/terminal/control",
  );
  expect(deviceUrl("/api/devices/desk/projects")).toBe("/api/devices/desk/projects");
  expect(deviceUrl("https://other.example/api/projects")).toBe(
    "https://other.example/api/projects",
  );
  vi.stubGlobal("location", new URL("http://localhost:4177/"));
  expect(deviceUrl("/api/projects")).toBe("/api/projects");
});

test("a signed-in session or device token mints a one-time login link for the phone", async () => {
  const { origin, cookie } = await setup();
  const endpoint = `${origin}/api/hub/login-link`;
  const mint = (headers = {}) => fetch(endpoint, { method: "POST", headers });
  expect((await mint()).status).toBe(401);
  expect((await mint({ Cookie: cookie })).status).toBe(403);
  expect((await mint({ Authorization: "Bearer wrong" })).status).toBe(401);
  const get = await fetch(endpoint, { headers: { Cookie: cookie, Origin: origin } });
  expect(get.status).toBe(405);
  expect(get.headers.get("allow")).toBe("POST");
  const fromDevice = await mint({ Authorization: "Bearer device-secret" });
  expect(fromDevice.status).toBe(200);
  expect(fromDevice.headers.get("cache-control")).toBe("no-store");
  const deviceLink = await fromDevice.json();
  expect(deviceLink.ttl).toBe(60);
  expect(deviceLink.url.startsWith(`${origin}/login?code=`)).toBe(true);
  expect(deviceLink.url).toMatch(/[?&]code=[a-f0-9]{64}$/);
  expect(JSON.stringify(deviceLink)).not.toContain("browser-secret");
  expect(JSON.stringify(deviceLink)).not.toContain("device-secret");
  const page = await fetch(deviceLink.url);
  expect(page.status).toBe(200);
  expect(page.headers.get("set-cookie")).toBeNull();
  expect(await page.text()).toContain("Projector Hub shell");
  const fromSession = await mint({ Cookie: cookie, Origin: origin });
  expect(fromSession.status).toBe(200);
  const sessionLink = await fromSession.json();
  const code = new URL(sessionLink.url).searchParams.get("code");
  const login = await fetch(`${origin}/api/hub/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ code }),
  });
  expect(login.status).toBe(200);
  const phoneCookie = cookies(login);
  expect(phoneCookie).toMatch(/projector_hub_rt=/);
  expect(
    await fetch(`${origin}/api/hub/session`, { headers: { Cookie: phoneCookie } }).then((r) =>
      r.json(),
    ),
  ).toEqual({ authenticated: true });
  expect(
    (
      await fetch(`${origin}/api/hub/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ code }),
      })
    ).status,
  ).toBe(401);
  const stillValid = await fetch(`${origin}/api/hub/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ code: new URL(deviceLink.url).searchParams.get("code") }),
  });
  expect(stillValid.status).toBe(200);
});

test("expired login links cannot create a session", async () => {
  const dir = await dataDir();
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
  const access = new HubAccess("http://localhost:4180", "secret", dir);
  const { url, ttl } = access.issueLoginLink();
  expect(ttl).toBe(60);
  const code = new URL(url).searchParams.get("code");
  await vi.advanceTimersByTimeAsync(60_001);
  const response = mockRes();
  await access.login(
    {
      headers: { host: "localhost:4180", "content-type": "application/json" },
      socket: { remoteAddress: "127.0.0.1" },
      async *[Symbol.asyncIterator]() {
        yield JSON.stringify({ code });
      },
    },
    response,
  );
  expect(response.headers["Set-Cookie"]).toBeUndefined();
  access.close();
  vi.useRealTimers();
});

test("only signed-in Hub sessions can explicitly reveal the device token", async () => {
  const { origin, cookie } = await setup();
  const endpoint = `${origin}/api/hub/device-token`;
  const reveal = (headers = {}) => fetch(endpoint, { method: "POST", headers });
  expect((await reveal({ Origin: origin })).status).toBe(401);
  expect((await reveal({ Origin: origin, Authorization: "Bearer device-secret" })).status).toBe(
    401,
  );
  expect((await reveal({ Origin: origin, Cookie: "projector_hub=" + "0".repeat(64) })).status).toBe(
    401,
  );
  expect((await reveal({ Cookie: cookie })).status).toBe(403);
  expect((await reveal({ Cookie: cookie, Origin: "https://other.example" })).status).toBe(403);
  const get = await fetch(endpoint, { headers: { Cookie: cookie } });
  expect(get.status).toBe(405);
  expect(get.headers.get("allow")).toBe("POST");
  const response = await reveal({ Cookie: cookie, Origin: origin });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ token: "device-secret" });
  for (const path of ["/api/hub/session", "/api/hub/devices", "/api/hub/health", "/"]) {
    const regular = await fetch(origin + path, { headers: { Cookie: cookie } });
    expect(await regular.text()).not.toContain("device-secret");
  }
  await fetch(`${origin}/api/hub/session`, { method: "DELETE", headers: { Cookie: cookie } });
  expect((await reveal({ Cookie: cookie, Origin: origin })).status).toBe(401);
});

test("Hub serves a public Vue shell, returns JSON login errors and revokes live sockets on logout", async () => {
  const { origin, cookie } = await setup();
  const shell = await fetch(`${origin}/login`).then((response) => response.text());
  expect(shell).toContain("Projector Hub shell");
  expect(shell).not.toContain("<form");
  expect(await fetch(`${origin}/api/hub/session`).then((r) => r.json())).toEqual({
    authenticated: false,
  });
  const bad = await fetch(`${origin}/api/hub/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "wrong" }),
  });
  expect(bad.status).toBe(401);
  expect(await bad.json()).toEqual({ error: "Неверный пароль" });
  const protectedPage = await fetch(`${origin}/devices/desk/projects/demo?ref=main`, {
    redirect: "manual",
  });
  expect(protectedPage.headers.get("location")).toBe(
    "/login?next=%2Fdevices%2Fdesk%2Fprojects%2Fdemo%3Fref%3Dmain",
  );
  const ws = new WebSocket(`${origin.replace("http", "ws")}/api/devices/desk/terminal/socket`, {
    headers: { Cookie: cookie, Origin: origin },
  });
  cleanups.push(() => ws.terminate());
  await once(ws, "open");
  const closed = once(ws, "close");
  const response = await fetch(`${origin}/api/hub/session`, {
    method: "DELETE",
    headers: { Cookie: cookie },
  });
  expect(response.status).toBe(200);
  await closed;
  const refused = await fetch(`${origin}/api/devices/desk/projects`, {
    headers: { Cookie: cookie },
  });
  expect(refused.status).toBe(401);
  expect(refused.headers.get("www-authenticate")).toBe('Session realm="Projector Hub"');
});

test("session expiry closes its live connections and never grants access to other sessions", async () => {
  const dir = await dataDir();
  vi.useFakeTimers();
  const access = new HubAccess("http://localhost:4180", "secret", dir);
  const response = mockRes();
  const req = {
    headers: { host: "localhost:4180", "content-type": "application/json" },
    socket: { remoteAddress: "127.0.0.1" },
    async *[Symbol.asyncIterator]() {
      yield JSON.stringify({ password: "secret" });
    },
  };
  await access.login(req, response);
  req.headers.cookie = cookies(response);
  const destroy = vi.fn();
  const connection = { destroy, once() {} };
  expect(access.track(req, connection)).toBe(true);
  expect(access.allowed(req)).toBe(true);
  await vi.advanceTimersByTimeAsync(8 * 60 * 60 * 1000 + 1);
  expect(access.allowed(req)).toBe(false);
  access.close();
  expect(destroy).toHaveBeenCalledOnce();
});

test("refresh cookie restores a session after Hub restart without the password", async () => {
  const { origin, cookie, root } = await setup({ connector: false });
  const stored = await readFile(join(root, "refresh.json"), "utf8");
  const refresh = cookie.match(/projector_hub_rt=([a-f0-9]{64})/)[1];
  expect(stored).not.toContain(refresh);
  expect(JSON.parse(stored).tokens[0].id).toMatch(/^[a-f0-9]{64}$/);
  if (process.platform !== "win32")
    expect((await stat(join(root, "refresh.json"))).mode & 0o777).toBe(0o600);
  const restored = await fetch(`${origin}/api/hub/session`, {
    headers: { Cookie: `projector_hub_rt=${refresh}` },
  });
  expect(await restored.json()).toEqual({ authenticated: true });
  const rotated = cookies(restored);
  expect(rotated).toMatch(/projector_hub=/);
  expect(rotated).toMatch(/projector_hub_rt=/);
  expect(rotated).not.toContain(refresh);
  expect(
    await fetch(`${origin}/api/hub/devices`, { headers: { Cookie: rotated } }).then((r) =>
      r.json(),
    ),
  ).toMatchObject({ devices: [] });
  const dir = await dataDir();
  const first = new HubAccess("http://localhost:4180", "secret", dir);
  const login = mockRes();
  await first.login(
    {
      headers: { host: "localhost:4180", "content-type": "application/json" },
      socket: { remoteAddress: "127.0.0.1" },
      async *[Symbol.asyncIterator]() {
        yield JSON.stringify({ password: "secret" });
      },
    },
    login,
  );
  const jar = cookies(login);
  first.close();
  const again = new HubAccess("http://localhost:4180", "secret", dir);
  const replay = mockRes();
  expect(
    again.allow(
      { headers: { host: "localhost:4180", cookie: jar }, socket: { remoteAddress: "127.0.0.1" } },
      replay,
    ),
  ).toBe(true);
  expect(cookies(replay)).toMatch(/projector_hub_rt=/);
  again.close();
});

test("expired session is restored from a rotating refresh token until reuse after grace", async () => {
  const dir = await dataDir();
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
  const access = new HubAccess("http://localhost:4180", "secret", dir);
  const login = mockRes();
  const req = {
    headers: { host: "localhost:4180", "content-type": "application/json" },
    socket: { remoteAddress: "127.0.0.1" },
    async *[Symbol.asyncIterator]() {
      yield JSON.stringify({ password: "secret" });
    },
  };
  await access.login(req, login);
  const jar = cookies(login);
  const firstRefresh = jar.match(/projector_hub_rt=([a-f0-9]{64})/)[1];
  req.headers.cookie = jar;
  await vi.advanceTimersByTimeAsync(8 * 60 * 60 * 1000 + 1);
  expect(access.allowed(req)).toBe(false);
  const first = mockRes();
  const second = mockRes();
  expect(access.allow(req, first)).toBe(true);
  expect(access.allow({ ...req, headers: { ...req.headers } }, second)).toBe(true);
  expect(cookies(first).match(/projector_hub_rt=([a-f0-9]{64})/)[1]).toBe(
    cookies(second).match(/projector_hub_rt=([a-f0-9]{64})/)[1],
  );
  const rotated = cookies(first);
  expect(rotated).not.toContain(firstRefresh);
  await vi.advanceTimersByTimeAsync(30_001);
  expect(
    access.allow(
      { headers: { host: "localhost:4180", cookie: jar }, socket: req.socket },
      mockRes(),
    ),
  ).toBe(false);
  const refreshOnly = rotated.split("; ").find((part) => part.startsWith("projector_hub_rt="));
  expect(
    access.allow(
      { headers: { host: "localhost:4180", cookie: refreshOnly }, socket: req.socket },
      mockRes(),
    ),
  ).toBe(false);
  access.close();
  const restarted = new HubAccess("http://localhost:4180", "secret", dir);
  expect(
    restarted.allow(
      { headers: { host: "localhost:4180", cookie: rotated }, socket: req.socket },
      mockRes(),
    ),
  ).toBe(false);
  restarted.close();
});

test("changing the Hub password invalidates persisted refresh tokens", async () => {
  const dir = await dataDir();
  const access = new HubAccess("http://localhost:4180", "secret", dir);
  const login = mockRes();
  await access.login(
    {
      headers: { host: "localhost:4180", "content-type": "application/json" },
      socket: { remoteAddress: "127.0.0.1" },
      async *[Symbol.asyncIterator]() {
        yield JSON.stringify({ password: "secret" });
      },
    },
    login,
  );
  const jar = cookies(login);
  access.close();
  const changed = new HubAccess("http://localhost:4180", "other", dir);
  expect(
    changed.allow(
      { headers: { host: "localhost:4180", cookie: jar }, socket: { remoteAddress: "127.0.0.1" } },
      mockRes(),
    ),
  ).toBe(false);
  changed.close();
});

test("logout revokes the refresh family so the browser cannot restore", async () => {
  const { origin, cookie } = await setup({ connector: false });
  await fetch(`${origin}/api/hub/session`, { method: "DELETE", headers: { Cookie: cookie } });
  expect(
    await fetch(`${origin}/api/hub/session`, { headers: { Cookie: cookie } }).then((r) => r.json()),
  ).toEqual({ authenticated: false });
  expect((await fetch(`${origin}/api/hub/devices`, { headers: { Cookie: cookie } })).status).toBe(
    401,
  );
});

test.each([
  "https://evil.example",
  "//evil.example",
  "/devices/desk/../../login",
  "/devices/desk/..\\evil",
  "/login",
])("post-login return path rejects %s", (value) => {
  expect(hubReturnPath(value)).toBe("/");
});
test("post-login return path preserves device, query and fragment", () => {
  expect(hubReturnPath("/devices/desk/projects/demo?ref=main#file")).toBe(
    "/devices/desk/projects/demo?ref=main#file",
  );
});

test("Hub and standalone agree on missing builds, SPA fallback and asset caching", async () => {
  const { mkdir } = await import("node:fs/promises");
  const { serveStatic: standalone } = await import("../../server/app/static.ts");
  const { serveStatic: hub } = await import("../modules/static/index.ts");
  const root = await dataDir();
  const server = createServer((req, res) => {
    const isHub = req.headers["x-fixture-hub"] === "1";
    void (isHub ? hub : standalone)(root, req, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const fixture of ["0", "1"]) {
    for (const method of ["GET", "HEAD"]) {
      const reply = await fetch(origin + "/", { method, headers: { "x-fixture-hub": fixture } });
      expect(reply.status).toBe(503);
      expect(await reply.text()).toBe(method === "GET" ? "Сначала выполните vp run build" : "");
    }
  }
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "assets/app.js"), "export {}");
  await writeFile(join(root, "index.html"), '<script src="/api/appearance/bootstrap.js"></script>');
  for (const fixture of ["0", "1"]) {
    const headers = { "x-fixture-hub": fixture };
    for (const method of ["GET", "HEAD"]) {
      const fallback = await fetch(origin + "/devices/desk/project", { method, headers });
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get("cache-control")).toBe("no-cache");
      const script =
        fixture === "1"
          ? "/api/devices/desk/appearance/bootstrap.js"
          : "/api/appearance/bootstrap.js";
      expect(await fallback.text()).toBe(
        method === "GET" ? `<script src="${script}"></script>` : "",
      );
      const asset = await fetch(origin + "/assets/app.js", { method, headers });
      expect(asset.status).toBe(200);
      expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      expect(await asset.text()).toBe(method === "GET" ? "export {}" : "");
      expect((await fetch(origin + "/assets/missing.js", { method, headers })).status).toBe(404);
    }
  }
});
