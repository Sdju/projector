import vm from "node:vm";
import { expect, test } from "vite-plus/test";
import { proxySuffix } from "../../core/modules/browser/index.ts";
import { pageShim } from "../modules/browser/page-shim.ts";

const suffix = proxySuffix("0123456789abcdef", 4177);
const context = { page: new URL("https://example.com/page/index.html"), suffix };
const proxied = (host) => `http://${host}.${suffix}`;

/** Внутренний код скрипта без тега: его можно выполнить в `node:vm`. */
function scriptOf(shim) {
  expect(shim.startsWith("<script>")).toBe(true);
  expect(shim.endsWith("</script>")).toBe(true);
  const source = shim.slice("<script>".length, -"</script>".length);
  expect(source).not.toContain("__ORIGIN__");
  expect(source).not.toContain("__SUFFIX__");
  return source;
}

/** Поддельная страница: запоминает, что именно получили fetch, XHR, sendBeacon, window.open, EventSource и WebSocket. */
function pageOf(shimContext = context, locationOverrides = {}) {
  const calls = { fetch: [], xhr: [], beacon: [], open: [], sse: [], ws: [] };
  const notices = [];
  const events = new Set();
  const listeners = new Map();
  class MockEventSource {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 2;
    constructor(url, init) {
      this.url = url;
      this.init = init;
      calls.sse.push([url, init]);
    }
  }
  class MockWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    constructor(url, protocols) {
      this.url = url;
      this.protocols = protocols;
      calls.ws.push([url, protocols]);
    }
  }
  const sandbox = {
    URL,
    Request,
    location: {
      origin: "https://example.com",
      protocol: "https:",
      host: "example.com",
      href: "https://example.com/page/index.html",
      pathname: "/page/index.html",
      search: "",
      hash: "",
      ...locationOverrides,
    },
    document: { title: "Example" },
    parent: { postMessage: (message) => notices.push(message) },
    addEventListener: (type, handler) => {
      events.add(type);
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    },
    setInterval: () => 0,
    XMLHttpRequest: class {
      open(method, url) {
        calls.xhr.push([method, url]);
      }
    },
    EventSource: MockEventSource,
    WebSocket: MockWebSocket,
    fetch: (input, init) => {
      calls.fetch.push([input, init]);
      return Promise.resolve("ok");
    },
    open: (url, target) => {
      calls.open.push([url, target]);
      return null;
    },
    navigator: {
      sendBeacon: (url, data) => {
        calls.beacon.push([url, data]);
        return true;
      },
    },
  };
  const global = vm.createContext(sandbox);
  global.window = global;
  new vm.Script(scriptOf(pageShim(shimContext)), { filename: "page-shim.js" }).runInContext(
    global,
    {
      timeout: 1_000,
    },
  );
  return {
    global,
    calls,
    notices,
    events,
    dispatch(type) {
      for (const handler of listeners.get(type) ?? []) handler();
    },
  };
}

test("shim source is valid JavaScript and reports the page and load phases to the parent", () => {
  const page = pageOf();
  expect([...page.events]).toEqual([
    "DOMContentLoaded",
    "load",
    "beforeunload",
    "popstate",
    "hashchange",
  ]);
  const notice = page.notices[0];
  expect(notice.projectorBrowser).toBe(true);
  expect(notice.url).toBe("https://example.com/page/index.html");
  expect(notice.title).toBe("Example");

  page.dispatch("DOMContentLoaded");
  expect(page.notices.at(-1)).toMatchObject({
    projectorBrowser: true,
    event: "interactive",
    url: "https://example.com/page/index.html",
  });

  page.dispatch("load");
  expect(page.notices.at(-1)).toMatchObject({
    projectorBrowser: true,
    event: "load",
    url: "https://example.com/page/index.html",
  });

  page.dispatch("beforeunload");
  expect(page.notices.at(-1)).toEqual({ projectorBrowser: true, event: "loading" });
});

test("shim sends absolute fetch addresses to the proxy and keeps local ones", () => {
  const page = pageOf();
  page.global.fetch("https://other.org/a.png");
  expect(page.calls.fetch.at(-1)[0]).toBe(`${proxied("other.org.s")}/a.png`);

  page.global.fetch("https://api.test:8443/v1?q=1#f");
  expect(page.calls.fetch.at(-1)[0]).toBe(`http://api.test.s8443.${suffix}/v1?q=1#f`);

  // Протокол-относительный адрес тоже абсолютный: схема берётся у самой страницы.
  page.global.fetch("//cdn.test/p.js");
  expect(page.calls.fetch.at(-1)[0]).toBe(`${proxied("cdn.test.s")}/p.js`);

  // Адрес уже в прокси повторно не переписывается, как и локальный, якорный и не-HTTP.
  page.global.fetch(`${proxied("other.org.s")}/a.png`);
  expect(page.calls.fetch.at(-1)[0]).toBe(`${proxied("other.org.s")}/a.png`);
  for (const value of [
    "/api/x",
    "rel/a.png",
    "#top",
    "mailto:a@b.test",
    "data:image/png;base64,AA",
  ]) {
    page.global.fetch(value);
    expect(page.calls.fetch.at(-1)[0]).toBe(value);
  }
});

test("Hub shim keeps resources on the device route and reports the real URL", () => {
  const prefix = "/api/devices/desk/browser/proxy";
  const page = pageOf(
    { page: context.page, suffix: proxySuffix("0123456789abcdef"), prefix },
    { origin: "null" },
  );
  page.global.fetch("https://other.org/a.png");
  expect(page.calls.fetch.at(-1)[0]).toBe(
    `${prefix}/other.org.s.0123456789abcdef.proxy.localhost/a.png`,
  );
  const alreadyProxied =
    "https://hub.example/api/devices/desk/browser/proxy/other.org.s.0123456789abcdef.proxy.localhost/a.png";
  page.global.fetch(alreadyProxied);
  expect(page.calls.fetch.at(-1)[0]).toBe(alreadyProxied);
});

test("Hub shim preserves the site key for root requests and uses the shared key for other sites", () => {
  const prefix = "/api/devices/desk/browser/proxy";
  const scoped = proxySuffix("0123456789abcdef0123456789abcdef");
  const shared = proxySuffix("0123456789abcdef");
  const base = `${prefix}/example.com.s.${scoped}`;
  const page = pageOf(
    { ...context, suffix: scoped, crossOriginSuffix: shared, prefix },
    { origin: "null", pathname: `${base}/page/index.html` },
  );
  expect(page.notices.at(-1).url).toBe(context.page.href);
  page.global.fetch("/assets/module.js");
  expect(page.calls.fetch.at(-1)[0]).toBe(`${base}/assets/module.js`);
  page.global.fetch(`${base}/assets/module.js`);
  expect(page.calls.fetch.at(-1)[0]).toBe(`${base}/assets/module.js`);
  const absoluteScoped = `https://hub.example${base}/assets/module.js`;
  page.global.fetch(absoluteScoped);
  expect(page.calls.fetch.at(-1)[0]).toBe(absoluteScoped);
  page.global.fetch("//cdn.test/module.js");
  expect(page.calls.fetch.at(-1)[0]).toBe(`${prefix}/cdn.test.s.${shared}/module.js`);
});

test("shim rewrites a Request, XHR, sendBeacon and window.open", () => {
  const page = pageOf();

  page.global.fetch(new Request("https://other.org/r.json"));
  const request = page.calls.fetch.at(-1)[0];
  expect(request instanceof Request).toBe(true);
  expect(request.url).toBe(`${proxied("other.org.s")}/r.json`);

  const xhr = new page.global.XMLHttpRequest();
  xhr.open("GET", "https://other.org/x");
  expect(page.calls.xhr.at(-1)).toEqual(["GET", `${proxied("other.org.s")}/x`]);
  xhr.open("GET", "/local");
  expect(page.calls.xhr.at(-1)).toEqual(["GET", "/local"]);

  page.global.navigator.sendBeacon("https://other.org/beacon", "body");
  expect(page.calls.beacon.at(-1)).toEqual([`${proxied("other.org.s")}/beacon`, "body"]);

  page.global.window.open("https://other.org/popup", "_blank");
  expect(page.calls.open.at(-1)).toEqual([`${proxied("other.org.s")}/popup`, "_blank"]);
  page.global.window.open();
  expect(page.calls.open.at(-1)[0]).toBeUndefined();
});

test("shim rewrites EventSource and WebSocket URLs and preserves constructors", () => {
  const page = pageOf();
  expect(page.global.EventSource.OPEN).toBe(1);
  const sse = new page.global.EventSource("https://other.org/events", { withCredentials: true });
  expect(sse instanceof page.global.EventSource).toBe(true);
  expect(page.calls.sse.at(-1)).toEqual([
    `${proxied("other.org.s")}/events`,
    { withCredentials: true },
  ]);
  new page.global.EventSource("/local-events");
  expect(page.calls.sse.at(-1)).toEqual(["/local-events", undefined]);

  expect(page.global.WebSocket.OPEN).toBe(1);
  const ws = new page.global.WebSocket("wss://api.test:8443/ws?x=1", ["v1"]);
  expect(ws instanceof page.global.WebSocket).toBe(true);
  expect(page.calls.ws.at(-1)).toEqual([`ws://api.test.s8443.${suffix}/ws?x=1`, ["v1"]]);
  new page.global.WebSocket("ws://127.0.0.1:5173/hmr");
  expect(page.calls.ws.at(-1)).toEqual([`ws://127.0.0.1.h5173.${suffix}/hmr`, undefined]);
  new page.global.WebSocket("/ws");
  expect(page.calls.ws.at(-1)).toEqual(["/ws", undefined]);
  new page.global.WebSocket(`ws://127.0.0.1.h5173.${suffix}/hmr`);
  expect(page.calls.ws.at(-1)).toEqual([`ws://127.0.0.1.h5173.${suffix}/hmr`, undefined]);

  const prefix = "/api/devices/desk/browser/proxy";
  const hubPage = pageOf(
    { page: context.page, suffix: proxySuffix("0123456789abcdef"), prefix },
    { origin: "null", protocol: "https:", host: "hub.example" },
  );
  new hubPage.global.EventSource("/events");
  expect(hubPage.calls.sse.at(-1)[0]).toBe(
    `${prefix}/example.com.s.0123456789abcdef.proxy.localhost/events`,
  );
  new hubPage.global.WebSocket("/ws");
  expect(hubPage.calls.ws.at(-1)[0]).toBe(
    `wss://hub.example${prefix}/example.com.s.0123456789abcdef.proxy.localhost/ws`,
  );
});

test("shim escapes </script> so the page cannot close its own element", () => {
  // Origin настоящего сайта такого не содержит, но подстановка обязана экранировать и это.
  const hostile = { page: { origin: "https://example.com</script><script>alert(1)" }, suffix };
  const shim = pageShim(hostile);
  expect(shim).toContain("<\\/script");
  expect(scriptOf(shim)).not.toMatch(/<\/script/i);
  // В обычном скрипте единственный закрывающий тег — последний.
  expect(pageShim(context).match(/<\/script/gi)).toHaveLength(1);
});
