/**
 * Single SharedWorker per origin for every Projector page:
 * - One `control` WebSocket carries server events (`/api/events` replacement) and terminal control.
 * - One lazy `data` WebSocket carries terminal PTY streams only while a terminal is open.
 * - Zero HTTP/1.1 connection slots consumed in normal operation (SSE fallback only when WS is absent).
 */
import { discardResponseBody } from "../../common/utilities/response-body.ts";

type Open = { type: "open"; channel: string; projectId: string; sessionId?: string; url: string };
type Consumer = {
  port: MessagePort;
  open: Open;
  kind: "control" | "data";
  opened: boolean;
  pending: number;
};
type EventPage = {
  id: string;
  seen: number;
  live: boolean;
};

const consumers = new Map<string, Consumer>();
const ports = new Map<MessagePort, number>();
const eventPages = new Map<MessagePort, EventPage>();
const links = new Map<"control" | "data", WebSocket>();
const stream =
  typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function"
    ? crypto.getRandomValues(new Uint32Array(4)).join("-")
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

let eventPrefix = "/api";
let eventWsUrl = "";
let eventNames: string[] = [];
let eventsOpened = false;
let controlEverOpened = false;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let reconnectDelay = 1000;
let sseSource: EventSource | undefined;

const post = (consumer: Consumer, message: unknown) => consumer.port.postMessage(message);
const liveEventPageIds = () =>
  [...eventPages.values()].filter((page) => page.live).map((page) => page.id);
const broadcastEventToPages = (message: unknown) => {
  for (const [port, page] of eventPages) if (page.live) port.postMessage(message);
};

function hasControlNeed() {
  return (
    liveEventPageIds().length > 0 || [...consumers.values()].some((item) => item.kind === "control")
  );
}

function sendControl(message: unknown) {
  const socket = links.get("control");
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function syncSsePages(add: string[], remove: string[]) {
  if (!add.length && !remove.length) return Promise.resolve(true);
  return fetch(`${eventPrefix}/events/pages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stream, add, remove }),
    keepalive: true,
  }).then(
    async (response) => {
      await discardResponseBody(response);
      return response.ok;
    },
    () => false,
  );
}

function startSseFallback() {
  if (sseSource || typeof EventSource !== "function") return;
  const current = (sseSource = new EventSource(`${eventPrefix}/events?client=${stream}`));
  for (const name of eventNames)
    current.addEventListener(name, (event) =>
      broadcastEventToPages({ type: "event", name, data: (event as MessageEvent).data }),
    );
  current.addEventListener("open", () => {
    eventsOpened = true;
    void syncSsePages(liveEventPageIds(), []).then(() =>
      broadcastEventToPages({ type: "event", name: "open", data: "" }),
    );
  });
  current.addEventListener("error", () => {
    eventsOpened = false;
  });
}

function stopSseFallback() {
  if (!sseSource) return;
  sseSource.close();
  sseSource = undefined;
  eventsOpened = false;
}

function ensureSocket(kind: "control" | "data", urlHref: string): WebSocket | undefined {
  const existing = links.get(kind);
  if (existing) {
    if (existing.url !== urlHref) return undefined;
    return existing;
  }
  if (kind === "control" && reconnectTimer !== undefined) {
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
  }
  const current = new WebSocket(urlHref);
  links.set(kind, current);
  current.onopen = () => {
    if (links.get(kind) !== current) return;
    if (kind === "control") {
      controlEverOpened = true;
      reconnectDelay = 1000;
      const pages = liveEventPageIds();
      if (pages.length) current.send(JSON.stringify({ type: "events-join", stream, pages }));
    }
    for (const item of consumers.values())
      if (item.kind === kind) current.send(JSON.stringify({ ...item.open, url: undefined }));
  };
  current.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (kind === "control" && message.type === "event") {
      broadcastEventToPages(message);
      return;
    }
    if (kind === "control" && message.type === "events-opened") {
      eventsOpened = true;
      broadcastEventToPages({ type: "event", name: "open", data: "" });
      return;
    }
    if (kind === "control" && message.type === "events-pages-synced") {
      const added = new Set<string>(Array.isArray(message.add) ? message.add : []);
      for (const [port, page] of eventPages)
        if (page.live && added.has(page.id))
          port.postMessage({ type: "event", name: "open", data: "" });
      return;
    }
    const consumer = consumers.get(message.channel);
    if (!consumer || consumer.kind !== kind) return;
    if (message.type === "opened") consumer.opened = true;
    if (message.type === "message") {
      consumer.pending += message.data.length;
      if (consumer.pending > 2 * 1024 * 1024) {
        removeConsumer(message.channel, true, 1013);
        return;
      }
    }
    post(consumer, message);
    if (message.type === "closed") removeConsumer(message.channel);
  };
  current.onclose = () => {
    if (links.get(kind) !== current) return;
    links.delete(kind);
    for (const [channel, item] of Array.from(consumers))
      if (item.kind === kind) removeConsumer(channel, true);
    if (kind === "control") {
      eventsOpened = false;
      if (liveEventPageIds().length > 0 && eventWsUrl) {
        if (!controlEverOpened && typeof EventSource === "function") {
          startSseFallback();
        } else {
          const delay = reconnectDelay;
          reconnectDelay = Math.min(reconnectDelay * 2, 10_000);
          reconnectTimer = setTimeout(() => {
            reconnectTimer = undefined;
            if (liveEventPageIds().length > 0 && eventWsUrl && !links.has("control"))
              ensureSocket("control", eventWsUrl);
          }, delay);
        }
      }
    }
  };
  current.onerror = () => current.close();
  return current;
}

function removeConsumer(channel: string, notify = false, code = 1006) {
  const consumer = consumers.get(channel);
  if (!consumer) return;
  consumers.delete(channel);
  const socket = links.get(consumer.kind);
  if (socket?.readyState === WebSocket.OPEN)
    socket.send(JSON.stringify({ type: "close", channel }));
  if (notify) post(consumer, { type: "closed", channel, code });
  const stillNeeded =
    consumer.kind === "control"
      ? hasControlNeed()
      : [...consumers.values()].some((item) => item.kind === "data");
  if (!stillNeeded) {
    links.delete(consumer.kind);
    socket?.close();
  }
}

function openConsumer(port: MessagePort, message: Open) {
  if (consumers.has(message.channel)) return;
  const original = new URL(message.url);
  const kind = original.pathname.endsWith("/control") ? "control" : "data";
  const url = new URL(original.pathname.replace(/\/(control|socket)$/, "/shared"), original);
  url.searchParams.set("kind", kind);
  const token = original.searchParams.get("token");
  if (token) url.searchParams.set("token", token);
  const existing = links.get(kind);
  // Never combine consumers with different credentials on an authenticated connection.
  if (existing && existing.url !== url.href) {
    port.postMessage({ type: "closed", channel: message.channel, code: 1008 });
    return;
  }
  consumers.set(message.channel, { port, open: message, kind, opened: false, pending: 0 });
  const socket = ensureSocket(kind, url.href);
  if (socket?.readyState === WebSocket.OPEN)
    socket.send(JSON.stringify({ ...message, url: undefined }));
}

function dropEventPage(port: MessagePort, page: EventPage, forget: boolean) {
  const wasLive = page.live;
  page.live = false;
  if (forget) eventPages.delete(port);
  if (wasLive) {
    if (sseSource) void syncSsePages([], [page.id]);
    else sendControl({ type: "events-pages", add: [], remove: [page.id] });
  }
  if (!liveEventPageIds().length && !eventPages.size) {
    stopSseFallback();
    if (reconnectTimer !== undefined) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
    if (!hasControlNeed()) {
      const socket = links.get("control");
      links.delete("control");
      socket?.close();
    }
  }
}

function reviveEventPage(port: MessagePort, page: EventPage) {
  page.live = true;
  if (sseSource) {
    if (eventsOpened)
      void syncSsePages([page.id], []).then(() =>
        port.postMessage({ type: "event", name: "open", data: "" }),
      );
    return;
  }
  const existing = links.get("control");
  if (!existing && eventWsUrl) {
    ensureSocket("control", eventWsUrl);
  } else if (existing?.readyState === WebSocket.OPEN) {
    if (eventsOpened) sendControl({ type: "events-pages", add: [page.id], remove: [] });
    else sendControl({ type: "events-join", stream, pages: liveEventPageIds() });
  }
}

const scope = self as unknown as { onconnect: (event: MessageEvent) => void };
scope.onconnect = (event) => {
  const port = event.ports[0]!;
  ports.set(port, Date.now());
  port.onmessage = (event) => {
    const now = Date.now();
    ports.set(port, now);
    const message = event.data;
    if (message.type === "pong") {
      const page = eventPages.get(port);
      if (page) {
        page.seen = now;
        if (!page.live) reviveEventPage(port, page);
      }
      return;
    }
    if (message.type === "events-join" && typeof message.page === "string") {
      const existing = eventPages.get(port);
      if (existing) {
        existing.seen = now;
        if (!existing.live) reviveEventPage(port, existing);
        return;
      }
      const candidate = message.apiPrefix ?? "";
      const requested = /^\/api\/devices\/[a-z0-9][a-z0-9-]{0,62}$/.test(candidate)
        ? candidate
        : "/api";
      if (eventPages.size && requested !== eventPrefix) return;
      eventPrefix = requested;
      if (typeof message.wsUrl === "string" && message.wsUrl) eventWsUrl = message.wsUrl;
      if (Array.isArray(message.eventNames)) eventNames = message.eventNames;
      const joined: EventPage = { id: message.page, seen: now, live: false };
      eventPages.set(port, joined);
      reviveEventPage(port, joined);
      return;
    }
    if (message.type === "events-leave") {
      const page = eventPages.get(port);
      if (page) dropEventPage(port, page, true);
      return;
    }
    if (message.type === "release") {
      for (const [channel, item] of Array.from(consumers))
        if (item.port === port) removeConsumer(channel);
      const page = eventPages.get(port);
      if (page) dropEventPage(port, page, true);
      ports.delete(port);
      port.close();
      return;
    }
    if (message.type === "open") {
      openConsumer(port, message);
      return;
    }
    const consumer = consumers.get(message.channel);
    if (!consumer || consumer.port !== port) return;
    if (message.type === "received") {
      consumer.pending = Math.max(0, consumer.pending - message.length);
      return;
    }
    if (message.type === "close") {
      removeConsumer(message.channel);
      return;
    }
    const socket = links.get(consumer.kind);
    if (message.type === "send" && consumer.opened && socket?.readyState === WebSocket.OPEN) {
      if (socket.bufferedAmount > 1024 * 1024) {
        removeConsumer(message.channel, true, 1013);
        return;
      }
      socket.send(JSON.stringify(message));
    }
  };
  port.start();
  port.postMessage({ type: "ready" });
};

setInterval(() => {
  const now = Date.now();
  for (const [port, lastSeen] of ports) {
    if (now - lastSeen > 120000) {
      for (const [channel, item] of Array.from(consumers))
        if (item.port === port) removeConsumer(channel, true);
      const page = eventPages.get(port);
      if (page) dropEventPage(port, page, false);
      ports.delete(port);
    } else {
      port.postMessage({ type: "ping" });
    }
  }
}, 15000);
