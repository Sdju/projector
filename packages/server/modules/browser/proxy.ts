import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  fromProxyUrl,
  DEVICE_BROWSER_CONTEXT,
  isLocalBrowserTarget,
  parseProxyApiPath,
  parseProxyHost,
  proxyUrl,
  proxySuffix,
  type ProxyHost,
  type DeviceBrowserContext,
} from "@ai-projector/core/modules/browser/index.ts";
import { isHubRequest, isLocalRequest } from "../access/index.ts";
import { relayBrowserHost } from "../hub/index.ts";
import { INTERNAL_MESSAGE, guardedLookup, isInternalLiteral } from "./guard.ts";
import { cookieHeader, siteOf, storeCookie } from "./cookies.ts";
import { proxyKey, proxyScopeKey } from "./key.ts";
import { rewriteCss, rewriteHtml, rewriteProxyUrl, type RewriteContext } from "./rewrite.ts";

interface ProxyRequest {
  host: ProxyHost;
  prefix?: string;
  localOnly: boolean;
  browser?: DeviceBrowserContext;
}

const MAX_REWRITE = 20 * 1024 * 1024;
const REQUEST_TIMEOUT = 30_000;
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

/** Заголовки запроса, которые переходят к сайту как есть. Cookie, Origin и Referer собираются отдельно. */
const FORWARDED = [
  "accept",
  "accept-language",
  "user-agent",
  "range",
  "if-range",
  "if-none-match",
  "if-modified-since",
  "content-type",
  "content-length",
  "authorization",
  "cache-control",
  "pragma",
  "x-requested-with",
  "access-control-request-method",
  "access-control-request-headers",
];
/** Заголовки ответа, которые запрещали бы встраивание, привязывали к настоящему origin или ломают переписанное тело. */
const DROPPED = new Set([
  "x-frame-options",
  "content-security-policy",
  "content-security-policy-report-only",
  "cross-origin-opener-policy",
  "cross-origin-embedder-policy",
  "cross-origin-resource-policy",
  "set-cookie",
  "set-cookie2",
  "strict-transport-security",
  "content-encoding",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "location",
  "content-location",
  "link",
  "report-to",
  "nel",
  "alt-svc",
  "public-key-pins",
  "clear-site-data",
  "origin-agent-cluster",
  "permissions-policy",
]);

class ProxyError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function fail(res: ServerResponse, status: number, message: string) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(message);
}

/** Настоящий origin, который сайт должен увидеть вместо origin прокси; `undefined`, если это не страница прокси. */
function realOrigin(value: string | undefined): string | undefined {
  if (!value) return;
  try {
    const host = parseProxyHost(new URL(value).host);
    return host?.origin;
  } catch {
    return;
  }
}

function charsetOf(type: string, head: Buffer): string {
  const label =
    type.match(/charset\s*=\s*["']?([\w:.-]+)/i)?.[1] ??
    (type.startsWith("text/html")
      ? head
          .subarray(0, 2048)
          .toString("latin1")
          .match(/<meta[^>]+charset\s*=\s*["']?([\w:.-]+)/i)?.[1]
      : undefined);
  try {
    return new TextDecoder(label ?? "utf-8").encoding;
  } catch {
    return "utf-8";
  }
}

function readLimited(response: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    response.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_REWRITE) {
        response.destroy();
        reject(new ProxyError(413, "Страница слишком большая для просмотра"));
        return;
      }
      chunks.push(chunk);
    });
    response.on("end", () => resolve(Buffer.concat(chunks)));
    response.on("error", reject);
  });
}

/** Заголовки запроса к сайту: Origin и Referer возвращаются к настоящим адресам, cookies берутся из jar. */
function upstreamHeaders(
  req: IncomingMessage,
  target: URL,
  browser?: DeviceBrowserContext,
): Record<string, string> {
  const headers: Record<string, string> = { "accept-encoding": "identity" };
  for (const name of FORWARDED) {
    const value = req.headers[name];
    if (typeof value === "string") headers[name] = value;
  }
  const origin = realOrigin(browser ? browser.origin : req.headers.origin);
  if (origin) headers.origin = origin;
  const rawReferer = browser ? browser.referer : req.headers.referer;
  const referer = rawReferer ? fromProxyUrl(rawReferer) : undefined;
  if (referer) headers.referer = referer;
  const initiator = origin ?? (referer ? new URL(referer).origin : undefined);
  const sameSite = !initiator || siteOf(new URL(initiator).hostname) === siteOf(target.hostname);
  const navigation = req.headers["sec-fetch-mode"] === "navigate" && req.method === "GET";
  const cookie = cookieHeader(target, { navigation, sameSite });
  if (cookie) headers.cookie = cookie;
  return headers;
}

function responseHeaders(
  upstream: IncomingMessage,
  context: RewriteContext,
  scoped: boolean,
  isolated: boolean,
): Record<string, string> {
  const target = context.page;
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(upstream.headers)) {
    if (DROPPED.has(name) || value === undefined) continue;
    if (name === "access-control-allow-origin") {
      let mapped = value as string;
      if (mapped !== "*" && mapped !== "null")
        mapped = (proxyUrl(mapped, context.suffix, context.prefix) ?? mapped).replace(/\/$/, "");
      out[name] = mapped;
      continue;
    }
    out[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  if (isolated) out["referrer-policy"] = "same-origin";
  const location = upstream.headers.location;
  if (location) {
    let next: URL | undefined;
    try {
      next = new URL(location, target);
    } catch {
      // Preserve an upstream Location that the URL parser cannot resolve.
    }
    // A cross-origin redirect cannot carry the Projector entry navigation into another LAN site.
    if (isolated && next && next.origin !== target.origin && isLocalBrowserTarget(next.href))
      throw new ProxyError(403, INTERNAL_MESSAGE);
    const mapped = next && rewriteProxyUrl(next, context);
    out.location = mapped ?? location;
    const status = upstream.statusCode ?? 0;
    // Keep the Projector iframe's entry referrer across redirects within the proxied site.
    if (isolated && mapped && next?.origin === target.origin && status >= 300 && status < 400)
      out["referrer-policy"] = "strict-origin-when-cross-origin";
  }
  if (scoped) {
    out["referrer-policy"] = "no-referrer";
    out["access-control-allow-origin"] = "null";
    delete out["access-control-allow-credentials"];
  }
  for (const header of upstream.headers["set-cookie"] ?? []) storeCookie(header, target);
  return out;
}

async function serve(
  req: IncomingMessage,
  res: ServerResponse,
  request: ProxyRequest,
  requestPath = req.url,
): Promise<void> {
  const { host, prefix = "", browser } = request;
  if (request.localOnly && !isLocalRequest(req))
    throw new ProxyError(403, "Прокси доступен только на этом компьютере");
  const internal = isLocalBrowserTarget(host.origin);
  const scope =
    !browser && internal && isHubRequest(req) && prefix.startsWith("/api/devices/")
      ? proxyScopeKey(prefix, new URL(host.origin).origin)
      : undefined;
  const scoped = scope !== undefined && host.nonce === scope;
  const key = proxyKey();
  if (!scoped && host.nonce !== key) throw new ProxyError(404, "Не найдено");
  const method = req.method ?? "GET";
  if (!METHODS.has(method)) throw new ProxyError(405, "Метод не поддерживается");
  if (scoped && method !== "GET" && method !== "HEAD") throw new ProxyError(403, INTERNAL_MESSAGE);
  if (!requestPath?.startsWith("/") || requestPath.startsWith("//"))
    throw new ProxyError(400, "Некорректный адрес");
  const target = new URL(requestPath, host.origin);
  if (target.origin !== host.origin) throw new ProxyError(400, "Некорректный адрес");
  const headers = upstreamHeaders(req, target, browser);
  const initiator = headers.origin ?? (headers.referer ? new URL(headers.referer).origin : "");
  if (internal) {
    const site = req.headers["sec-fetch-site"];
    const allowed = browser
      ? initiator === target.origin || (!initiator && (browser.entry || site === "same-origin"))
      : (!initiator || initiator === target.origin) && (scoped || site !== "cross-site");
    if (!allowed) throw new ProxyError(403, INTERNAL_MESSAGE);
  }
  if (!internal && isInternalLiteral(target.hostname)) throw new ProxyError(403, INTERNAL_MESSAGE);

  // Сам документ получает адрес с ключом своего origin: обычные относительные ссылки наследуют его.
  if (scope && !scoped && method === "GET" && req.headers["sec-fetch-mode"] === "navigate") {
    const location = proxyUrl(target, proxySuffix(scope), prefix);
    if (location) {
      res.writeHead(307, { Location: location, "Cache-Control": "no-store" });
      res.end();
      return;
    }
  }
  const context: RewriteContext = {
    page: target,
    suffix: host.suffix,
    prefix,
    crossOriginSuffix: scoped ? proxySuffix(key) : undefined,
  };
  const send = target.protocol === "https:" ? httpsRequest : httpRequest;
  const upstream = await new Promise<IncomingMessage>((resolve, reject) => {
    const outgoing = send(
      target,
      {
        method,
        headers,
        lookup: internal ? undefined : guardedLookup,
        timeout: REQUEST_TIMEOUT,
      },
      resolve,
    );
    outgoing.on("timeout", () => outgoing.destroy(new ProxyError(504, "Сайт не отвечает")));
    outgoing.on("error", (error) =>
      reject(
        error instanceof ProxyError
          ? error
          : new ProxyError(
              error.message === INTERNAL_MESSAGE ? 403 : 502,
              error.message === INTERNAL_MESSAGE
                ? INTERNAL_MESSAGE
                : `Не удалось открыть сайт: ${error.message}`,
            ),
      ),
    );
    res.on("close", () => outgoing.destroy());
    if (method === "GET" || method === "HEAD") outgoing.end();
    else req.pipe(outgoing);
  });

  const status = upstream.statusCode ?? 502;
  const response = responseHeaders(upstream, context, scoped, !!browser);
  const type = (upstream.headers["content-type"] ?? "").toLowerCase();
  const rewrite =
    method !== "HEAD" &&
    status !== 204 &&
    status !== 304 &&
    (type.startsWith("text/html") || type.startsWith("text/css"));
  if (!rewrite) {
    if (upstream.headers["content-length"])
      response["content-length"] = upstream.headers["content-length"];
    res.writeHead(status, response);
    if (method === "HEAD") {
      upstream.resume();
      res.end();
      return;
    }
    upstream.pipe(res);
    upstream.on("error", () => res.destroy());
    return;
  }
  const raw = await readLimited(upstream);
  const text = new TextDecoder(charsetOf(type, raw)).decode(raw);
  const html = type.startsWith("text/html");
  const body = Buffer.from(html ? rewriteHtml(text, context) : rewriteCss(text, context), "utf8");
  delete response.etag;
  delete response["last-modified"];
  response["content-type"] = `${type.split(";")[0]}; charset=utf-8`;
  response["content-length"] = String(body.length);
  response["cache-control"] = "no-store";
  res.writeHead(status, response);
  res.end(body);
}

/**
 * Запрос к origin прокси (`<хост>.<тег>.<nonce>.proxy.localhost`). Выполняется до общей проверки
 * доступа: Host такого запроса не доверенный, поэтому обработчик сам требует loopback-клиента и nonce.
 * Возвращает `false`, если запрос не к прокси.
 */
export async function handleProxyHost(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const host = parseProxyHost(req.headers.host ?? "");
  if (!host) return false;
  try {
    if (host.device) relayBrowserHost(req, res, host);
    else await serve(req, res, { host, localOnly: true });
  } catch (error) {
    if (error instanceof ProxyError) fail(res, error.status, error.message);
    else fail(res, 500, "Ошибка прокси");
  }
  return true;
}

/** Device-scoped прокси: общий API проверяет клиента, Hub дополнительно полагается на nonce. */
export async function handleProxyApi(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const parsed = parseProxyApiPath(req.url ?? "");
  if (!parsed) {
    fail(res, 404, "Не найдено");
    return;
  }
  const forwarded = req.headers["x-projector-hub-browser-prefix"];
  const prefix =
    isHubRequest(req) &&
    typeof forwarded === "string" &&
    /^\/api\/devices\/[a-z0-9][a-z0-9-]{0,62}\/browser\/proxy$/.test(forwarded)
      ? forwarded
      : "/api/browser/proxy";
  let browser: DeviceBrowserContext | undefined;
  if (parsed.host.device) {
    const context = req.headers[DEVICE_BROWSER_CONTEXT];
    if (
      prefix !== `/api/devices/${parsed.host.device}/browser/proxy` ||
      typeof context !== "string"
    ) {
      fail(res, 403, "Изолированный прокси доступен через локальный relay");
      return;
    }
    try {
      const value = JSON.parse(context);
      if (typeof value?.entry !== "boolean") throw new Error("Invalid browser context");
      browser = {
        entry: value.entry,
        origin: typeof value.origin === "string" ? value.origin : undefined,
        referer: typeof value.referer === "string" ? value.referer : undefined,
      };
    } catch {
      fail(res, 400, "Некорректный контекст прокси");
      return;
    }
  }
  await serve(
    req,
    res,
    { host: parsed.host, prefix: browser ? "" : prefix, localOnly: false, browser },
    parsed.path,
  ).catch((error) => {
    if (error instanceof ProxyError) fail(res, error.status, error.message);
    else fail(res, 500, "Ошибка прокси");
  });
}

/** Запрос адресован origin прокси (по заголовку Host). */
export const isProxyHost = (req: IncomingMessage) => !!parseProxyHost(req.headers.host ?? "");
