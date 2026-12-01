import type { IncomingMessage } from "node:http";
import {
  DEVICE_BROWSER_CONTEXT,
  fromProxyUrl,
  parseProxyHost,
  type DeviceBrowserContext,
  type ProxyHost,
} from "@ai-projector/core/modules/browser/index.ts";
import { isHubRequest } from "../access/index.ts";
import { cookieHeader, siteOf } from "./cookies.ts";

export interface ProxyRequest {
  host: ProxyHost;
  prefix?: string;
  localOnly: boolean;
  browser?: DeviceBrowserContext;
}

export const REQUEST_TIMEOUT = 30_000;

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
  "last-event-id",
  "x-requested-with",
  "access-control-request-method",
  "access-control-request-headers",
];

export class ProxyError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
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

/** Заголовки запроса к сайту: Origin и Referer возвращаются к настоящим адресам, cookies берутся из jar. */
export function upstreamHeaders(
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

export function parseApiPrefix(req: IncomingMessage): string {
  const forwarded = req.headers["x-projector-hub-browser-prefix"];
  return isHubRequest(req) &&
    typeof forwarded === "string" &&
    /^\/api\/devices\/[a-z0-9][a-z0-9-]{0,62}\/browser\/proxy$/.test(forwarded)
    ? forwarded
    : "/api/browser/proxy";
}

export function parseDeviceBrowserContext(
  req: IncomingMessage,
  device: string,
  prefix: string,
): DeviceBrowserContext {
  const context = req.headers[DEVICE_BROWSER_CONTEXT];
  if (prefix !== `/api/devices/${device}/browser/proxy` || typeof context !== "string")
    throw new ProxyError(403, "Изолированный прокси доступен через локальный relay");
  try {
    const value = JSON.parse(context);
    if (typeof value?.entry !== "boolean") throw new Error("Invalid browser context");
    return {
      entry: value.entry,
      origin: typeof value.origin === "string" ? value.origin : undefined,
      referer: typeof value.referer === "string" ? value.referer : undefined,
    };
  } catch {
    throw new ProxyError(400, "Некорректный контекст прокси");
  }
}
