import { addAbortListener } from "node:events";
import {
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { request as httpsRequest } from "node:https";
import type { Duplex } from "node:stream";
import type { HttpServer } from "vite-plus";
import {
  DEVICE_BROWSER_CONTEXT,
  isBrowserDocumentRequest,
  parseProxyHost,
  proxyAvailableFor,
  proxyErrorHtml,
  type DeviceBrowserContext,
  type ProxyHost,
} from "@ai-projector/core/modules/browser/index.ts";
import { accessAllowed, isLocalRequest } from "../access/index.ts";
import { hubRelayConnection } from "./hub.ts";

const devicePath = /^\/api\/devices\/[a-z0-9][a-z0-9-]{0,62}\//;
const RELAY_HEADERS_TIMEOUT_MS = 30_000;
const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "upgrade",
]);

function relay(
  req: IncomingMessage,
  target: ServerResponse | Duplex,
  head?: Buffer,
  browser?: { path: string; context: DeviceBrowserContext; targetUrl?: string },
): void {
  const response = "writeHead" in target ? target : undefined;
  const fail = (status: number, message: string, browserMessage?: string) => {
    if (target.destroyed) return;
    if (response) {
      if (response.headersSent) response.destroy();
      else if (browser && isBrowserDocumentRequest(req.headers))
        response
          .writeHead(status, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          })
          .end(proxyErrorHtml(status, browserMessage ?? message, browser.targetUrl));
      else
        response
          .writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" })
          .end(JSON.stringify({ error: message }));
    } else {
      target.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
    }
  };
  const requireOrigin = !response || !["GET", "HEAD"].includes(req.method ?? "");
  if (!isLocalRequest(req) || (!browser && !accessAllowed(req, requireOrigin))) {
    fail(403, "Forbidden", "Прокси устройства доступен только с этого компьютера");
    return;
  }
  const connection = hubRelayConnection();
  if (!connection) {
    fail(503, "Hub unavailable", "Hub недоступен — проверьте подключение устройства");
    return;
  }
  const { config, signal } = connection;
  const path = new URL(browser?.path ?? req.url ?? "/", "http://localhost");
  const url = new URL(config.url);
  url.pathname = path.pathname;
  url.search = path.search;
  const headers = { ...req.headers };
  for (const name of Object.keys(headers)) {
    if (
      ["host", "authorization", "cookie", "referer", "forwarded"].includes(name) ||
      (!head && HOP_BY_HOP_HEADERS.has(name)) ||
      name.startsWith("x-forwarded-") ||
      name.startsWith("x-projector-hub")
    )
      delete headers[name];
  }
  if (headers.origin) headers.origin = config.url;
  headers["x-projector-hub-relay"] = config.token;
  if (browser) {
    headers[DEVICE_BROWSER_CONTEXT] = JSON.stringify(browser.context);
    if (req.headers.authorization) headers.authorization = req.headers.authorization;
  }
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  // Disable keep-alive pooling so a stale socket closed by an upstream proxy cannot ECONNRESET a POST.
  const upstream = request(url, { method: req.method, headers, agent: false });
  const abort = addAbortListener(signal, () => target.destroy());
  target.once("close", () => {
    abort[Symbol.dispose]();
    upstream.destroy();
  });
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    upstream.destroy();
  }, RELAY_HEADERS_TIMEOUT_MS);
  timeout.unref();
  upstream.on("error", () => {
    clearTimeout(timeout);
    fail(
      timedOut ? 504 : 502,
      timedOut ? "Hub request timed out" : "Hub connection failed",
      timedOut ? "Превышено время ожидания ответа от Hub" : "Не удалось подключиться к Hub",
    );
  });
  upstream.on("response", (incoming) => {
    clearTimeout(timeout);
    if (!response) {
      incoming.resume();
      fail(incoming.statusCode ?? 502, "Hub upgrade failed");
      return;
    }
    const headers = { ...incoming.headers };
    const connectionTokens = String(headers.connection ?? "")
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean);
    for (const name of [...HOP_BY_HOP_HEADERS, ...connectionTokens]) delete headers[name];
    delete headers["set-cookie"];
    // A stale relay must surface the failure in the local UI instead of triggering Hub login.
    if (headers["www-authenticate"] === 'Session realm="Projector Hub"')
      delete headers["www-authenticate"];
    response.writeHead(incoming.statusCode ?? 502, headers);
    if (incoming.headers["content-type"]?.toLowerCase().startsWith("text/event-stream"))
      response.flushHeaders();
    incoming.on("error", () => response.destroy());
    response.once("close", () => incoming.destroy());
    incoming.pipe(response);
  });
  upstream.on("upgrade", (incoming, socket, buffered) => {
    clearTimeout(timeout);
    if (response) {
      socket.destroy();
      fail(502, "Unexpected Hub upgrade");
      return;
    }
    const lines = [`HTTP/1.1 ${incoming.statusCode} ${incoming.statusMessage}`];
    for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
      if (incoming.rawHeaders[i]?.toLowerCase() !== "set-cookie")
        lines.push(`${incoming.rawHeaders[i]}: ${incoming.rawHeaders[i + 1]}`);
    }
    target.write(lines.join("\r\n") + "\r\n\r\n");
    if (buffered.length) target.write(buffered);
    if (head?.length) socket.write(head);
    socket.on("error", () => target.destroy());
    socket.once("close", () => target.destroy());
    target.on("error", () => socket.destroy());
    target.once("close", () => socket.destroy());
    target.pipe(socket).pipe(target);
  });
  req.once("aborted", () => upstream.destroy());
  if (head) upstream.end();
  else req.pipe(upstream);
}

/** Relay browser hosts can only address the proxy API on the device encoded in their hostname. */
export function relayBrowserHost(req: IncomingMessage, res: ServerResponse, host: ProxyHost): void {
  const rawPath = req.url ?? "/";
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) {
    res.writeHead(400).end();
    return;
  }
  const localHost = new URL(`http://${req.headers.host}`);
  const path = new URL(rawPath, localHost);
  if (path.origin !== localHost.origin) {
    res.writeHead(400).end();
    return;
  }
  const origin = URL.parse(req.headers.origin ?? "");
  const referer = URL.parse(req.headers.referer ?? "");
  const sameDevice = (source: URL | null) =>
    source?.protocol === "http:" &&
    source.port === localHost.port &&
    parseProxyHost(source.host)?.device === host.device;
  if (
    (req.headers.origin && (!sameDevice(origin) || origin?.origin !== req.headers.origin)) ||
    (!["GET", "HEAD"].includes(req.method ?? "") &&
      !sameDevice(origin) &&
      referer?.origin !== localHost.origin)
  ) {
    res.writeHead(403).end();
    return;
  }
  const entry =
    req.method === "GET" &&
    req.headers["sec-fetch-mode"] === "navigate" &&
    (req.headers["sec-fetch-site"] === "none" ||
      (!!referer &&
        referer.protocol === "http:" &&
        referer.port === localHost.port &&
        proxyAvailableFor(referer.hostname)));
  relay(req, res, undefined, {
    path: `/api/devices/${host.device}/browser/proxy/${localHost.host}${path.pathname}${path.search}`,
    targetUrl: `${host.origin}${path.pathname}${path.search}`,
    context: {
      entry,
      origin: sameDevice(origin) ? origin?.origin : undefined,
      referer: sameDevice(referer) ? referer?.href : undefined,
    },
  });
}

/** Relay WebSocket upgrades for isolated Hub browser hosts (`*.<device>.d.proxy.localhost`). */
export function relayBrowserUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  host: ProxyHost,
): void {
  const rawPath = req.url ?? "/";
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) {
    socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    return;
  }
  const localHost = new URL(`http://${req.headers.host}`);
  const path = new URL(rawPath, localHost);
  if (path.origin !== localHost.origin) {
    socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    return;
  }
  const origin = URL.parse(req.headers.origin ?? "");
  const sameDevice =
    origin?.protocol === "http:" &&
    origin.port === localHost.port &&
    origin.origin === req.headers.origin &&
    parseProxyHost(origin.host)?.device === host.device;
  if (!sameDevice) {
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    return;
  }
  relay(req, socket, head, {
    path: `/api/devices/${host.device}/browser/proxy/${localHost.host}${path.pathname}${path.search}`,
    context: {
      entry: false,
      origin: origin.origin,
    },
  });
}

export function handleHubRelay(req: IncomingMessage, res: ServerResponse, path: string): boolean {
  if (!devicePath.test(path)) return false;
  relay(req, res);
  return true;
}

export function attachHubRelay(server: Server | HttpServer): () => void {
  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (devicePath.test(req.url ?? "")) relay(req, socket, head);
  };
  server.on("upgrade", upgrade);
  return () => server.off("upgrade", upgrade);
}
