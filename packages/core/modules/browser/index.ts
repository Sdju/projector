/**
 * Адреса псевдобраузера. Страница из интернета открывается с собственного origin
 * `<хост>.<тег>.<nonce>.proxy.localhost:<порт>`: у неё настоящие относительные ссылки,
 * fetch и хранилище, а API Projector остаётся на другом origin.
 */
export const PROXY_DOMAIN = "proxy.localhost";
export const PROXY_API_PATH = "/api/browser/proxy";

export function isOpaqueDeviceProxyRead(path: string, method?: string, origin?: string): boolean {
  return (
    origin === "null" &&
    (method === "GET" || method === "HEAD") &&
    /^\/api\/devices\/[a-z0-9][a-z0-9-]{0,62}\/browser\/proxy\/[^/?]+\.[0-9a-f]{32}\.proxy\.localhost(?:[/?]|$)/.test(
      path,
    )
  );
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);
const PRIVATE_HOST =
  /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)|\.(?:localhost|local)$/;
const PROXY_HOST =
  /^([a-z0-9-]+(?:\.[a-z0-9-]+)*)\.([sh])(\d{0,5})\.([0-9a-f]{16}(?:[0-9a-f]{16})?)(?:\.([a-z0-9][a-z0-9-]{0,62})\.d)?\.proxy\.localhost(?::(\d{1,5}))?$/i;

export const DEVICE_BROWSER_CONTEXT = "x-projector-hub-browser-context";

export interface DeviceBrowserContext {
  entry: boolean;
  origin?: string;
  referer?: string;
}

/** Доводит ввод адресной строки до URL: без схемы это localhost-порт, домен или поисковый запрос. */
export function normalizeBrowserInput(input: string): string {
  const text = input.trim();
  if (!text) return "";
  if (/^https?:\/\//i.test(text)) return new URL(text).href;
  if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(text))
    return new URL(`http://${text}`).href;
  if (/^:\d{2,5}(?:[/?#]|$)/.test(text)) return new URL(`http://localhost${text}`).href;
  if (!/\s/.test(text) && /^[^\s/]+\.[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(text))
    return new URL(`https://${text}`).href;
  return `https://duckduckgo.com/?q=${encodeURIComponent(text)}`;
}

/** Страницы машины и локальной сети (dev-серверы) открываются напрямую, без прокси. */
export function isLocalBrowserTarget(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return LOCAL_HOSTS.has(host) || PRIVATE_HOST.test(host);
  } catch {
    return false;
  }
}

/** Прокси доступен, когда Projector открыт на этом компьютере: `*.localhost` указывает на него. */
export function proxyAvailableFor(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/** Окончание хоста прокси: `<nonce>.proxy.localhost[:порт]`. */
export function proxySuffix(nonce: string, port: string | number = "", device?: string): string {
  return `${nonce}.${device ? `${device}.d.` : ""}${PROXY_DOMAIN}${port ? `:${port}` : ""}`;
}

/** Адрес на origin прокси или в device-scoped API Hub; `undefined` для не-http(s) и IPv6. */
export function proxyUrl(url: string | URL, suffix: string, prefix = ""): string | undefined {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return;
  if (target.hostname.includes(":")) return;
  const tag = (target.protocol === "https:" ? "s" : "h") + target.port;
  const host = `${target.hostname}.${tag}.${suffix}`;
  if (host.length > 253) return;
  if (prefix) return `${prefix}/${host}${target.pathname}${target.search}${target.hash}`;
  return `http://${host}${target.pathname}${target.search}${target.hash}`;
}

export interface ProxyHost {
  /** Origin настоящего сайта: `https://example.com`. */
  origin: string;
  nonce: string;
  device?: string;
  /** Окончание хоста прокси с портом: им же собираются адреса других сайтов. */
  suffix: string;
}

/** Разбирает заголовок Host запроса к прокси; `undefined`, если это не хост прокси. */
export function parseProxyHost(host: string): ProxyHost | undefined {
  const match = host.toLowerCase().match(PROXY_HOST);
  if (!match) return;
  const [, hostname, scheme, targetPort, nonce, device, port] = match as unknown as [
    string,
    string,
    string,
    string,
    string,
    string | undefined,
    string | undefined,
  ];
  return {
    origin: `${scheme === "s" ? "https" : "http"}://${hostname}${targetPort ? `:${targetPort}` : ""}`,
    nonce,
    suffix: proxySuffix(nonce, port, device),
    ...(device ? { device } : {}),
  };
}

/** Адрес настоящего сайта по адресу на origin прокси или в device-scoped API Hub. */
export function fromProxyUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    const host = parseProxyHost(parsed.host);
    if (host) return `${host.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
    const match = parsed.pathname.match(
      /\/api\/(?:devices\/[a-z0-9][a-z0-9-]{0,62}\/)?browser\/proxy\/([^/]+)(\/.*)?$/,
    );
    const apiHost = match ? parseProxyHost(decodeURIComponent(match[1]!)) : undefined;
    if (apiHost) return `${apiHost.origin}${match![2] ?? "/"}${parsed.search}${parsed.hash}`;
  } catch {
    return;
  }
}

/** Разбирает `/api/browser/proxy/<origin-key>/...` после прохождения доступа к API. */
export function parseProxyApiPath(value: string): { host: ProxyHost; path: string } | undefined {
  try {
    const parsed = new URL(value, "http://localhost");
    if (!parsed.pathname.startsWith(`${PROXY_API_PATH}/`)) return;
    const rest = parsed.pathname.slice(PROXY_API_PATH.length + 1);
    const separator = rest.indexOf("/");
    const host = parseProxyHost(
      decodeURIComponent(separator === -1 ? rest : rest.slice(0, separator)),
    );
    if (!host) return;
    return {
      host,
      path: `${separator === -1 ? "/" : rest.slice(separator)}${parsed.search}`,
    };
  } catch {
    return;
  }
}
