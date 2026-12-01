import { request as httpRequest, type IncomingMessage, type Server } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Duplex } from "node:stream";
import type { HttpServer } from "vite-plus";
import {
  isLocalBrowserTarget,
  parseProxyApiPath,
  parseProxyHost,
  type DeviceBrowserContext,
} from "@ai-projector/core/modules/browser/index.ts";
import { accessAllowed, isLocalRequest } from "../access/index.ts";
import { relayBrowserUpgrade } from "../hub/index.ts";
import { INTERNAL_MESSAGE, guardedLookup, isInternalLiteral } from "./guard.ts";
import { storeCookie } from "./cookies.ts";
import { proxyKey } from "./key.ts";
import {
  ProxyError,
  REQUEST_TIMEOUT,
  parseApiPrefix,
  parseDeviceBrowserContext,
  upstreamHeaders,
  type ProxyRequest,
} from "./common.ts";

const WS_HEADERS = [
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-protocol",
  "sec-websocket-extensions",
];

function failUpgrade(socket: Duplex, status: number, message: string): void {
  if (socket.destroyed) return;
  socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
}

function serveUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  request: ProxyRequest,
  requestPath = req.url,
): void {
  const { host, browser } = request;
  socket.on("error", () => socket.destroy());
  if (request.localOnly && !isLocalRequest(req)) {
    failUpgrade(socket, 403, "Forbidden");
    return;
  }
  if (host.nonce !== proxyKey()) {
    failUpgrade(socket, 404, "Not Found");
    return;
  }
  if (req.headers.upgrade?.toLowerCase() !== "websocket") {
    failUpgrade(socket, 400, "Bad Request");
    return;
  }
  if (!requestPath?.startsWith("/") || requestPath.startsWith("//")) {
    failUpgrade(socket, 400, "Bad Request");
    return;
  }
  const target = new URL(requestPath, host.origin);
  if (target.origin !== host.origin) {
    failUpgrade(socket, 400, "Bad Request");
    return;
  }
  const internal = isLocalBrowserTarget(host.origin);
  const headers = upstreamHeaders(req, target, browser);
  headers.connection = "Upgrade";
  headers.upgrade = "websocket";
  for (const name of WS_HEADERS) {
    const value = req.headers[name];
    if (typeof value === "string") headers[name] = value;
  }
  const initiator = headers.origin ?? (headers.referer ? new URL(headers.referer).origin : "");
  if (internal && initiator !== target.origin) {
    failUpgrade(socket, 403, "Forbidden");
    return;
  }
  if (!internal && isInternalLiteral(target.hostname)) {
    failUpgrade(socket, 403, "Forbidden");
    return;
  }
  const send = target.protocol === "https:" ? httpsRequest : httpRequest;
  const outgoing = send(target, {
    method: "GET",
    headers,
    lookup: internal ? undefined : guardedLookup,
    timeout: REQUEST_TIMEOUT,
  });
  let upgraded = false;
  outgoing.on("timeout", () => outgoing.destroy(new ProxyError(504, "Gateway Timeout")));
  outgoing.on("error", (error) => {
    if (error instanceof ProxyError) failUpgrade(socket, error.status, error.message);
    else if (error.message === INTERNAL_MESSAGE) failUpgrade(socket, 403, "Forbidden");
    else failUpgrade(socket, 502, "Bad Gateway");
  });
  outgoing.on("response", (incoming) => {
    outgoing.setTimeout(0);
    incoming.resume();
    failUpgrade(socket, incoming.statusCode ?? 502, incoming.statusMessage || "Bad Gateway");
  });
  outgoing.on("upgrade", (incoming, upstreamSocket, buffered) => {
    upgraded = true;
    outgoing.setTimeout(0);
    upstreamSocket.setTimeout(0);
    for (const header of incoming.headers["set-cookie"] ?? []) storeCookie(header, target);
    const lines = [`HTTP/1.1 ${incoming.statusCode} ${incoming.statusMessage}`];
    for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
      if (incoming.rawHeaders[i]?.toLowerCase() !== "set-cookie")
        lines.push(`${incoming.rawHeaders[i]}: ${incoming.rawHeaders[i + 1]}`);
    }
    socket.write(lines.join("\r\n") + "\r\n\r\n");
    if (buffered.length) socket.write(buffered);
    if (head.length) upstreamSocket.write(head);
    upstreamSocket.on("error", () => socket.destroy());
    upstreamSocket.once("close", () => socket.destroy());
    socket.once("close", () => upstreamSocket.destroy());
    socket.pipe(upstreamSocket).pipe(socket);
  });
  socket.once("close", () => {
    if (!upgraded) outgoing.destroy();
  });
  outgoing.end();
}

/** WebSocket upgrade для origin прокси (`*.proxy.localhost`). Возвращает `false`, если запрос не к прокси. */
export function handleProxyHostUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
): boolean {
  const host = parseProxyHost(req.headers.host ?? "");
  if (!host) return false;
  if (host.device) relayBrowserUpgrade(req, socket, head, host);
  else serveUpgrade(req, socket, head, { host, localOnly: true });
  return true;
}

/** WebSocket upgrade через device-scoped API Hub (только isolated-origin relay). */
export function handleProxyApiUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
  if (!(req.url ?? "").startsWith("/api/browser/proxy/")) return false;
  if (!accessAllowed(req, true)) {
    failUpgrade(socket, 403, "Forbidden");
    return true;
  }
  const parsed = parseProxyApiPath(req.url ?? "");
  if (!parsed) {
    failUpgrade(socket, 404, "Not Found");
    return true;
  }
  if (!parsed.host.device) {
    failUpgrade(socket, 403, "Forbidden");
    return true;
  }
  const prefix = parseApiPrefix(req);
  let browser: DeviceBrowserContext;
  try {
    browser = parseDeviceBrowserContext(req, parsed.host.device, prefix);
  } catch (error) {
    failUpgrade(
      socket,
      error instanceof ProxyError ? error.status : 500,
      error instanceof ProxyError && error.status === 400 ? "Bad Request" : "Forbidden",
    );
    return true;
  }
  serveUpgrade(
    req,
    socket,
    head,
    { host: parsed.host, prefix: "", localOnly: false, browser },
    parsed.path,
  );
  return true;
}

/** Подключает обработку WebSocket-апгрейдов на origin прокси (`*.proxy.localhost`). */
export function attachBrowserProxy(server: Server | HttpServer): () => void {
  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    handleProxyHostUpgrade(req, socket, head);
  };
  server.on("upgrade", upgrade);
  return () => server.off("upgrade", upgrade);
}

/** Подключает обработку WebSocket-апгрейдов для Hub ingress (`/api/browser/proxy/...`). */
export function attachBrowserProxyApi(server: Server | HttpServer): () => void {
  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    handleProxyApiUpgrade(req, socket, head);
  };
  server.on("upgrade", upgrade);
  return () => server.off("upgrade", upgrade);
}
