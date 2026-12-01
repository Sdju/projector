/**
 * Скрипт страницы прокси. Отдельный исходник, а не строка внутри `rewrite.ts`: код исполняется в
 * браузере, поэтому его читают и правят как обычный JavaScript.
 */

/** Страница, ответ которой переписывается: её настоящий адрес и окончание хоста прокси. */
export interface PageContext {
  /** Настоящий адрес документа. */
  page: URL;
  /** `<nonce>.proxy.localhost:<порт>` */
  suffix: string;
  /** Путь device-scoped прокси Hub; для локального origin прокси пуст. */
  prefix?: string;
  /** Общий суффикс для ссылок с изолированной страницы на другие origin. */
  crossOriginSuffix?: string;
}

/**
 * Плейсхолдеры `__ORIGIN__` и `__SUFFIX__` заменяются JSON-строками, поэтому origin и суффикс
 * попадают в код экранированными, а шаблон остаётся читаемым текстом.
 */
const PLACEHOLDER = /__([A-Z]+)__/g;

function fill(template: string, values: Record<string, string>): string {
  return template.replace(PLACEHOLDER, (whole: string, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`Неизвестный плейсхолдер скрипта страницы: ${whole}`);
    return value;
  });
}

/**
 * Тело скрипта. Абсолютные адреса из JavaScript (fetch, XHR, sendBeacon, window.open) получают
 * origin прокси, а родителю уходит настоящий адрес и заголовок для адресной строки.
 *
 * Ограничение: адрес собирается из частей (`url.origin + "/api"`) уже после подмены, поэтому
 * такой запрос прокси не увидит. Заменяются только значения, переданные целиком.
 */
const PAGE_SHIM = `
(function () {
  var pageOrigin = __ORIGIN__;
  var proxySuffix = __SUFFIX__;
  var crossOriginSuffix = __CROSSORIGINSUFFIX__;
  var proxyPrefix = __PREFIX__;
  var proxyBase = __BASE__;
  // В Hub также переписываются адреса от корня сайта.
  var absolute = /^(?:https?:)?\\/\\//i;
  var wsAbsolute = /^(?:wss?|https?):\\/\\//i;

  /**
   * Адрес на origin прокси. Исходное значение остаётся, если адрес относительно текущего пути,
   * уже ведёт в прокси, передан не строкой или это IPv6-хост (у него нет поддомена).
   */
  function mapUrl(value) {
    try {
      var text = typeof value === "string" ? value : value instanceof URL ? value.href : "";
      if (!absolute.test(text) && !(proxyPrefix && text.charAt(0) === "/")) return value;
      if (proxyPrefix && text.indexOf(proxyPrefix + "/") === 0) return value;
      var url = new URL(text, pageOrigin);
      var suffix = url.origin === pageOrigin ? proxySuffix : crossOriginSuffix;
      var sameHostSuffix =
        url.host.slice(-proxySuffix.length) === proxySuffix ||
        url.host.slice(-crossOriginSuffix.length) === crossOriginSuffix;
      var proxySegment =
        proxyPrefix && url.pathname.indexOf(proxyPrefix + "/") === 0
          ? url.pathname.slice(proxyPrefix.length + 1).split("/")[0]
          : "";
      var proxiedPath =
        !!proxySegment &&
        (url.origin === location.origin ||
          proxySegment.slice(-proxySuffix.length - 1) === "." + proxySuffix ||
          proxySegment.slice(-crossOriginSuffix.length - 1) === "." + crossOriginSuffix);
      if (url.hostname.indexOf(":") >= 0 || sameHostSuffix || proxiedPath) return value;
      var scheme = url.protocol === "https:" ? "s" : "h";
      var host = url.hostname + "." + scheme + url.port + "." + suffix;
      return (proxyPrefix ? proxyPrefix + "/" + host : "http://" + host) + url.pathname + url.search + url.hash;
    } catch (error) {
      return value;
    }
  }

  function mapWsUrl(value) {
    try {
      var text = typeof value === "string" ? value : value instanceof URL ? value.href : "";
      if (!text) return value;
      var isAbsolute = wsAbsolute.test(text) || text.indexOf("//") === 0;
      if (!isAbsolute && !(proxyPrefix && text.charAt(0) === "/")) return value;
      if (proxyPrefix && text.indexOf(proxyPrefix + "/") === 0) return value;
      var normalized = text.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:");
      var url = new URL(normalized, pageOrigin);
      if (url.protocol !== "http:" && url.protocol !== "https:") return value;
      var suffix = url.origin === pageOrigin ? proxySuffix : crossOriginSuffix;
      var sameHostSuffix =
        url.host.slice(-proxySuffix.length) === proxySuffix ||
        url.host.slice(-crossOriginSuffix.length) === crossOriginSuffix;
      var proxySegment =
        proxyPrefix && url.pathname.indexOf(proxyPrefix + "/") === 0
          ? url.pathname.slice(proxyPrefix.length + 1).split("/")[0]
          : "";
      var proxiedPath =
        !!proxySegment &&
        (url.origin === location.origin ||
          proxySegment.slice(-proxySuffix.length - 1) === "." + proxySuffix ||
          proxySegment.slice(-crossOriginSuffix.length - 1) === "." + crossOriginSuffix);
      if (url.hostname.indexOf(":") >= 0 || sameHostSuffix || proxiedPath) return value;
      var scheme = url.protocol === "https:" ? "s" : "h";
      var host = url.hostname + "." + scheme + url.port + "." + suffix;
      var wsProto = location.protocol === "https:" ? "wss:" : "ws:";
      return (
        (proxyPrefix ? wsProto + "//" + location.host + proxyPrefix + "/" + host : "ws://" + host) +
        url.pathname +
        url.search
      );
    } catch (error) {
      return value;
    }
  }

  // fetch: строка и URL заменяются, у Request меняется адрес, остальные варианты идут как есть.
  var nativeFetch = window.fetch;
  if (nativeFetch)
    window.fetch = function (input, init) {
      try {
        if (typeof input === "string" || input instanceof URL) input = mapUrl(input);
        else if (input && input.url) {
          var mapped = mapUrl(input.url);
          if (mapped !== input.url) input = new Request(mapped, input);
        }
      } catch (error) {}
      return nativeFetch.call(this, input, init);
    };

  // XMLHttpRequest: адрес — второй аргумент open().
  var nativeXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    arguments[1] = mapUrl(url);
    return nativeXhrOpen.apply(this, arguments);
  };

  // navigator.sendBeacon: адрес — первый аргумент.
  if (navigator.sendBeacon) {
    var nativeBeacon = navigator.sendBeacon;
    navigator.sendBeacon = function (url, data) {
      return nativeBeacon.call(this, mapUrl(url), data);
    };
  }

  // window.open: адрес тоже первый аргумент; вызов без адреса не меняется.
  var nativeWindowOpen = window.open;
  window.open = function (url) {
    arguments[0] = mapUrl(url);
    return nativeWindowOpen.apply(this, arguments);
  };

  // EventSource (SSE): адрес — первый аргумент конструктора.
  if (typeof window.EventSource === "function") {
    var NativeEventSource = window.EventSource;
    var ProxyEventSource = function (url, init) {
      return init === undefined
        ? new NativeEventSource(mapUrl(url))
        : new NativeEventSource(mapUrl(url), init);
    };
    ProxyEventSource.prototype = NativeEventSource.prototype;
    ProxyEventSource.CONNECTING = NativeEventSource.CONNECTING;
    ProxyEventSource.OPEN = NativeEventSource.OPEN;
    ProxyEventSource.CLOSED = NativeEventSource.CLOSED;
    window.EventSource = ProxyEventSource;
  }

  // WebSocket: адрес — первый аргумент конструктора.
  if (typeof window.WebSocket === "function") {
    var NativeWebSocket = window.WebSocket;
    var ProxyWebSocket = function (url, protocols) {
      return protocols === undefined
        ? new NativeWebSocket(mapWsUrl(url))
        : new NativeWebSocket(mapWsUrl(url), protocols);
    };
    ProxyWebSocket.prototype = NativeWebSocket.prototype;
    ProxyWebSocket.CONNECTING = NativeWebSocket.CONNECTING;
    ProxyWebSocket.OPEN = NativeWebSocket.OPEN;
    ProxyWebSocket.CLOSING = NativeWebSocket.CLOSING;
    ProxyWebSocket.CLOSED = NativeWebSocket.CLOSED;
    window.WebSocket = ProxyWebSocket;
  }

  // Родителю нужен настоящий адрес страницы, заголовок и фаза загрузки для адресной строки и индикаторов Projector.
  var reported = "";
  function currentLocation() {
    var pathname = location.pathname;
    if (proxyBase && pathname.indexOf(proxyBase) === 0)
      pathname = pathname.slice(proxyBase.length) || "/";
    return { url: pageOrigin + pathname + location.search + location.hash, title: document.title };
  }
  function notify(event) {
    var state = currentLocation();
    try {
      parent.postMessage(
        { projectorBrowser: true, event: event, url: state.url, title: state.title },
        "*",
      );
    } catch (error) {}
  }
  function report() {
    var state = currentLocation();
    var current = state.url + "\\n" + state.title;
    if (current === reported) return;
    reported = current;
    try {
      parent.postMessage({ projectorBrowser: true, url: state.url, title: state.title }, "*");
    } catch (error) {}
  }
  addEventListener("DOMContentLoaded", function () {
    report();
    notify("interactive");
  });
  addEventListener("load", function () {
    report();
    notify("load");
  });
  addEventListener("beforeunload", function () {
    try {
      parent.postMessage({ projectorBrowser: true, event: "loading" }, "*");
    } catch (error) {}
  });
  addEventListener("popstate", report);
  addEventListener("hashchange", report);
  setInterval(report, 500);
  report();
})();
`;

/** Готовый к вставке `<script>`: `</script>` внутри кода не должен закрыть элемент раньше времени. */
export function pageShim(context: PageContext): string {
  const scheme = context.page.protocol === "https:" ? "s" : "h";
  const host = `${context.page.hostname}.${scheme}${context.page.port}.${context.suffix}`;
  const source = fill(PAGE_SHIM, {
    ORIGIN: JSON.stringify(context.page.origin),
    SUFFIX: JSON.stringify(context.suffix),
    CROSSORIGINSUFFIX: JSON.stringify(context.crossOriginSuffix ?? context.suffix),
    PREFIX: JSON.stringify(context.prefix ?? ""),
    BASE: JSON.stringify(context.prefix ? `${context.prefix}/${host}` : ""),
  });
  return `<script>${source.replace(/<\/script/gi, "<\\/script")}</script>`;
}
