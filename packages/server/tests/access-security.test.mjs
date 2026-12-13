import { expect, onTestFinished, test } from "vite-plus/test";
import { expectPrivate } from "../../../tests/fixtures/private.mjs";
import { mkdtemp, rm, writeFile, chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { once } from "node:events";
import { networkInterfaces, tmpdir } from "node:os";
import {
  accessAllowed,
  authorizeHttp,
  setLanPassword,
  hasLanPassword,
} from "../modules/access/index.ts";
import { lanPasswordPath } from "../../core/modules/app-paths/index.ts";
import { handleApi } from "../app/api.ts";
import { attachTerminalServer } from "../modules/terminal/index.ts";
import { attachTerminalControlServer } from "../modules/terminal-control/index.ts";
import { updateProjects } from "../modules/projects/index.ts";
import { WebSocket } from "ws";

async function isolatedLan() {
  const dir = await mkdtemp(join(tmpdir(), "projector-access-security-"));
  const previous = { data: process.env.XDG_DATA_HOME, network: process.env.PROJECTOR_NETWORK };
  process.env.XDG_DATA_HOME = dir;
  process.env.PROJECTOR_NETWORK = "lan";
  onTestFinished(async () => {
    for (const [key, value] of [
      ["XDG_DATA_HOME", previous.data],
      ["PROJECTOR_NETWORK", previous.network],
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true });
  });
  setLanPassword("test-only-password");
  return dir;
}

function fakeRequest(host = "127.0.0.1:4177", address = "192.0.2.10", headers = {}) {
  return { headers: { host, ...headers }, socket: { remoteAddress: address } };
}

function send(server, hostname, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname, port: server.address().port, path, headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (data) => {
        body += data;
      });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

const WAIT_MS = 5_000;

/** Turns a stalled wait into a failing assertion instead of a minute-long hang. */
function within(promise, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Timed out after ${WAIT_MS} ms waiting for ${label}`)),
      WAIT_MS,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function lanAddress() {
  return Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;
}

/** Vite dev middlewares behind the same LAN gate the desktop server uses. */
async function viteServer(dir) {
  const { createServer: createVite } = await import("vite-plus");
  const vite = await createVite({
    configFile: join(process.cwd(), "vite.config.ts"),
    cacheDir: join(dir, "vite-cache"),
    server: { middlewareMode: true, hmr: false, ws: false },
    logLevel: "error",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  onTestFinished(() => vite.close());
  return listen(createServer(vite.middlewares));
}

function rawUpgrade(server, requestLine) {
  return new Promise((resolve, reject) => {
    const socket = connect(server.address().port, "127.0.0.1", () => socket.write(requestLine));
    let raw = "";
    socket.setTimeout(WAIT_MS, () =>
      socket.destroy(new Error(`Timed out after ${WAIT_MS} ms waiting for a raw HTTP answer`)),
    );
    socket.on("data", (chunk) => {
      raw += chunk;
    });
    socket.on("end", () => resolve(raw));
    socket.on("error", reject);
  });
}

async function listen(server) {
  server.listen(0, "0.0.0.0");
  await within(once(server, "listening"), "the test HTTP server to listen");
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return server;
}

test("LAN cannot turn attacker-controlled Host/Origin into local authority", async () => {
  await isolatedLan();
  for (const host of [
    "attacker.invalid:4177",
    "user@localhost:4177",
    "localhost:4177/path",
    "[",
    "",
  ]) {
    const req = fakeRequest(host, "127.0.0.1", { origin: `http://${host}` });
    expect(accessAllowed(req, false), host).toBe(false);
  }
  expect(
    accessAllowed(
      fakeRequest("127.0.0.1:4177", "127.0.0.1", { origin: "https://attacker.invalid" }),
      false,
    ),
  ).toBe(false);
});

test.skipIf(!lanAddress())(
  "only loopback can confirm personal use of a ChatGPT subscription",
  async () => {
    await isolatedLan();
    const server = await listen(createServer((req, res) => void handleApi(req, res)));
    const path = "/api/providers/chatgpt/personal-access";
    const url = (host) => `http://${host}:${server.address().port}${path}`;
    const update = {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-password" },
      body: JSON.stringify({ channel: "lan", allowed: true }),
    };
    const remote = await fetch(url(lanAddress()), update);
    expect(remote.status).toBe(403);
    expect(await remote.json()).toMatchObject({
      error: expect.stringContaining("локальной машины"),
    });

    const initial = await fetch(url("127.0.0.1"));
    expect(await initial.json()).toEqual({ lan: false, hub: false, activeHub: null });
    const local = await fetch(url("127.0.0.1"), update);
    expect(local.status).toBe(200);
    expect(await local.json()).toEqual({ lan: true, hub: false, activeHub: null });
  },
);

test("corrupt credentials fail closed, and replacing a password restores file permissions", async () => {
  await isolatedLan();
  const lan = fakeRequest("192.0.2.1:4177", "192.0.2.10", { authorization: "Bearer arbitrary" });
  for (const data of ["", "corrupt", "ab:zz", "a".repeat(32) + ":" + "a".repeat(2)]) {
    await writeFile(lanPasswordPath(), data);
    expect(hasLanPassword).toThrow(/Повреждён/);
    expect(accessAllowed(lan, false), data).toBe(false);
  }
  // A loopback client never consults the damaged file, so the refusal above is the LAN rule.
  expect(
    accessAllowed(
      fakeRequest("127.0.0.1:4177", "127.0.0.1", { authorization: "Bearer arbitrary" }),
      false,
    ),
    "loopback bypass is not what denies the LAN client",
  ).toBe(true);
  await rm(lanPasswordPath());
  await mkdir(lanPasswordPath());
  expect(accessAllowed(lan, false), "unreadable credential path").toBe(false);
  await rm(lanPasswordPath(), { recursive: true });
  setLanPassword("test-only-password");
  await chmod(lanPasswordPath(), 0o644);
  setLanPassword("replacement");
  await expectPrivate(lanPasswordPath());
});

test("fetch isolates LAN credentials and prompts only on an explicit LAN challenge", async () => {
  const previous = { fetch: globalThis.fetch, window: globalThis.window };
  const calls = [];
  const responses = [];
  let prompts = 0;
  const { watch } = await import("vue");
  const { dialogQueue, resolveDialog } = await import("../../client/common/utilities/dialog.ts");
  globalThis.window = { location: { origin: "http://localhost:4177" } };
  const stopDialogs = watch(
    dialogQueue,
    (items) => {
      for (const item of items) {
        prompts++;
        resolveDialog(item.id, "new-test-password");
      }
    },
    { flush: "sync" },
  );
  globalThis.fetch = async (url, init) => {
    calls.push({ url, authorization: new Headers(init?.headers).get("Authorization") });
    return responses.shift() ?? new Response("{}");
  };
  onTestFinished(() => {
    stopDialogs();
    globalThis.fetch = previous.fetch;
    if (previous.window === undefined) delete globalThis.window;
    else globalThis.window = previous.window;
    delete globalThis[Symbol.for("projector.native-fetch")];
  });
  const auth = await import("../../client/common/utilities/lan-auth.ts");
  auth.setLanPassword("test-only-password");
  for (const url of [
    "//attacker.invalid/collect",
    "/\\attacker.invalid/collect",
    "https://attacker.invalid/collect",
  ]) {
    await auth.authedFetch(url);
    expect(calls.at(-1).authorization, url).toBe(null);
  }
  await auth.authedFetch("/api/app/network");
  expect(calls.at(-1).authorization).toBe("Bearer test-only-password");
  auth.clearLanPassword();
  for (const challenge of [null, 'Bearer realm="GitHub"']) {
    responses.push(
      new Response('{"error":"GitHub authorization expired"}', {
        status: 401,
        headers: challenge ? { "WWW-Authenticate": challenge } : {},
      }),
    );
    const before = calls.length;
    const response = await auth.authedFetch(
      "/api/integrations/github/browse/repository?repository=vuejs/core",
    );
    expect(response.status).toBe(401);
    expect(prompts, "upstream authentication is not a LAN password challenge").toBe(0);
    expect(calls.length, "no password retry against GitHub").toBe(before + 1);
  }
  responses.push(
    new Response("{}", {
      status: 401,
      headers: { "WWW-Authenticate": 'Bearer realm="Projector LAN"' },
    }),
  );
  expect((await auth.authedFetch("/api/app/network")).status).toBe(200);
  expect(prompts).toBe(1);
  expect(calls.at(-1).authorization).toBe("Bearer new-test-password");
  auth.clearLanPassword();
});

test("Vite and static resources require LAN authentication, and the session cookie works for assets and the WebSocket", async (t) => {
  const dir = await isolatedLan();
  const address = lanAddress();
  if (!address) return t.skip("No non-loopback IPv4 interface available");
  const server = await viteServer(dir);
  const headers = { Host: "localhost:4177" };
  const unauthorized = await send(server, address, "/api/app/network", headers);
  expect(unauthorized.status).toBe(401);
  expect(unauthorized.headers["www-authenticate"]).toBe('Bearer realm="Projector LAN"');
  const resources = [
    "/package.json",
    `/@fs${process.cwd()}/packages/server/modules/access/access.ts?raw`,
  ];
  for (const path of resources) {
    expect((await send(server, address, path, headers)).status, path).toBe(401);
  }
  const login = await send(server, address, "/projects", { ...headers, Accept: "text/html" });
  expect(login.status).toBe(200);
  expect(login.body).toMatch(/Пароль доступа/);
  expect(login.body).toContain("prefers-color-scheme: light");
  const accepted = await send(server, address, "/api/app/network", {
    ...headers,
    Authorization: "Bearer test-only-password",
  });
  expect(accepted.status).toBe(200);
  const setCookie = accepted.headers["set-cookie"][0];
  expect(setCookie).toMatch(/HttpOnly; SameSite=Strict/);
  expect(setCookie).not.toMatch(/test-only-password/);
  const cookie = setCookie.split(";")[0];
  for (const path of resources) {
    expect((await send(server, address, path, { ...headers, Cookie: cookie })).status, path).toBe(
      200,
    );
  }
  expect(
    accessAllowed(
      fakeRequest("localhost:4177", address, { cookie, origin: "http://localhost:4177" }),
      true,
    ),
    "WebSocket cookie",
  ).toBe(true);
});

test("replacing the LAN password closes the WebSocket session, and a foreign Origin is refused", async (t) => {
  await isolatedLan();
  const address = lanAddress();
  if (!address) return t.skip("No non-loopback IPv4 interface available");
  const server = await listen(
    createServer((req, res) => {
      if (!authorizeHttp(req, res)) return;
      void handleApi(req, res);
    }),
  );
  const headers = { Host: "localhost:4177" };
  const accepted = await send(server, address, "/api/app/network", {
    ...headers,
    Authorization: "Bearer test-only-password",
  });
  expect(accepted.status).toBe(200);
  const cookie = accepted.headers["set-cookie"][0].split(";")[0];
  expect(
    accessAllowed(
      fakeRequest("localhost:4177", address, { cookie, origin: "http://attacker.invalid" }),
      true,
    ),
    "foreign Origin",
  ).toBe(false);
  await updateProjects((projects) =>
    projects.push({
      id: "security-test",
      name: "security-test",
      path: process.cwd(),
      commands: [],
      createdAt: new Date().toISOString(),
      mode: "server",
      url: "",
      icon: "",
      defaultCommandId: "",
    }),
  );
  attachTerminalControlServer(server);
  const client = new WebSocket(
    `ws://${address}:${server.address().port}/api/terminal/control?project=security-test`,
    {
      origin: "http://localhost:4177",
      headers: { Host: "localhost:4177", Cookie: cookie },
    },
  );
  onTestFinished(() => client.terminate());
  const snapshot = within(once(client, "message"), "the terminal control snapshot");
  await within(once(client, "open"), "the terminal control WebSocket to open");
  expect(JSON.parse(String((await snapshot)[0])).type).toBe("sessions");
  const closed = within(
    once(client, "close"),
    "the terminal control WebSocket to close after the password change",
  );
  setLanPassword("replacement");
  await closed;
  expect(
    (await send(server, address, "/api/app/network", { ...headers, Cookie: cookie })).status,
  ).toBe(401);
});

test("a malformed WebSocket upgrade answers 400 and leaves HTTP and both upgrade handlers alive", async () => {
  await isolatedLan();
  const server = await listen(
    createServer((req, res) => {
      if (!authorizeHttp(req, res)) return;
      void handleApi(req, res);
    }),
  );
  attachTerminalServer(server);
  attachTerminalControlServer(server);
  const response = await rawUpgrade(
    server,
    "GET //[ HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
  );
  expect(response).toMatch(/^HTTP\/1.1 400/);
  expect(
    await rawUpgrade(
      server,
      "GET /api/terminal/socket?session=missing HTTP/1.1\r\nHost: localhost:4177\r\nOrigin: http://localhost:4177\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
    ),
    "terminal upgrade handler remains alive",
  ).toMatch(/^HTTP\/1.1 404/);
  expect(
    await rawUpgrade(
      server,
      "GET /api/terminal/control?project=missing HTTP/1.1\r\nHost: localhost:4177\r\nOrigin: http://localhost:4177\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
    ),
    "terminal control upgrade handler remains alive",
  ).toMatch(/^HTTP\/1.1 404/);
  expect((await send(server, "127.0.0.1", "/api/app/network")).status, "server remains alive").toBe(
    200,
  );
});

test("a project SVG icon is served with a sandboxing policy and nosniff", async () => {
  const dir = await isolatedLan();
  const server = await listen(
    createServer((req, res) => {
      if (!authorizeHttp(req, res)) return;
      void handleApi(req, res);
    }),
  );
  const project = join(dir, "svg");
  await mkdir(project);
  await writeFile(
    join(project, "favicon.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  );
  const icon = await send(
    server,
    "127.0.0.1",
    `/api/preview-icon?path=${encodeURIComponent(project)}`,
  );
  expect(icon.status).toBe(200);
  expect(icon.headers["content-security-policy"]).toBe("default-src 'none'; sandbox");
  expect(icon.headers["x-content-type-options"]).toBe("nosniff");
});
