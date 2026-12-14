import { deviceApiPrefix, deviceUrl } from "../../common/utilities/device-url.ts";
import { lanPassword } from "../../common/utilities/lan-auth.ts";

export type EventHandler = (name: string, data: string) => void;

/** WebSocket-compatible surface used by both the legacy and shared terminal transports. */
export interface TerminalSocket {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  send(data: string): void;
  close(): void;
}

const WORKER_STATE = Symbol.for("projector.realtime-worker");

interface SharedWorkerHost {
  ctor: typeof SharedWorker;
  worker: SharedWorker;
  ready: boolean;
  onReady: Set<() => void>;
  onError: Set<() => void>;
  channels: Map<string, SharedSocket>;
  eventHandler?: EventHandler;
}

const root = globalThis as typeof globalThis & { [WORKER_STATE]?: SharedWorkerHost };

function controlWsUrl(): string {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const host = location.host || "localhost";
  const url = new URL(deviceUrl("/api/terminal/shared"), `${protocol}//${host}`);
  url.searchParams.set("kind", "control");
  const token = lanPassword();
  if (token) url.searchParams.set("token", token);
  return url.href;
}

function releaseHost() {
  const host = root[WORKER_STATE];
  if (!host) return;
  delete root[WORKER_STATE];
  try {
    host.worker.port.postMessage({ type: "release" });
    host.worker.port.close();
  } catch {
    // Port may already be closed.
  }
}

function ensureHost(): SharedWorkerHost {
  if (root[WORKER_STATE] && root[WORKER_STATE].ctor === SharedWorker) return root[WORKER_STATE];
  if (root[WORKER_STATE]) releaseHost();
  const worker = new SharedWorker(new URL("./realtime.worker.ts", import.meta.url), {
    type: "module",
    name: "projector-realtime-v1" + deviceApiPrefix(),
  });
  const host: SharedWorkerHost = {
    ctor: SharedWorker,
    worker,
    ready: false,
    onReady: new Set(),
    onError: new Set(),
    channels: new Map(),
  };
  root[WORKER_STATE] = host;
  worker.port.onmessage = (event) => {
    if (root[WORKER_STATE] !== host) return;
    const message = event.data;
    if (message.type === "ready") {
      host.ready = true;
      for (const cb of host.onReady) cb();
      host.onReady.clear();
      return;
    }
    if (message.type === "ping") {
      worker.port.postMessage({ type: "pong" });
      return;
    }
    if (message.type === "event") {
      host.eventHandler?.(message.name, message.data);
      return;
    }
    const channel = host.channels.get(message.channel);
    if (!channel) return;
    if (message.type === "opened") channel.opened();
    else if (message.type === "message") {
      worker.port.postMessage({
        type: "received",
        channel: message.channel,
        length: message.data.length,
      });
      channel.onmessage?.(new MessageEvent("message", { data: message.data }));
    } else if (message.type === "closed") {
      channel.ended(message.code, message.code === 1006 || message.code === 1008);
    }
  };
  worker.onerror = () => {
    if (root[WORKER_STATE] !== host) return;
    const affected = [...host.channels.values()];
    const errors = [...host.onError];
    releaseHost();
    for (const channel of affected) channel.ended(1006);
    for (const cb of errors) cb();
  };
  worker.port.start();
  return host;
}

function directSse(clientId: string, eventNames: readonly string[], handler: EventHandler): void {
  const source = new EventSource(deviceUrl(`/api/events?client=${clientId}`));
  for (const name of eventNames)
    source.addEventListener(name, (event) => handler(name, (event as MessageEvent).data));
  source.addEventListener("open", () => handler("open", ""));
}

const EVENTS_CONN = Symbol.for("projector.page-events");
const page = globalThis as typeof globalThis & { [EVENTS_CONN]?: { handler: EventHandler } };

/**
 * Connects the page to server events through the single browser-wide SharedWorker WebSocket.
 * Falls back to direct EventSource only when SharedWorker is disabled (`eventsTransport=legacy`)
 * or fails to initialize.
 */
export function connectRealtimeEvents(
  clientId: string,
  eventNames: readonly string[],
  handler: EventHandler,
): void {
  const existing = page[EVENTS_CONN];
  if (existing) {
    existing.handler = handler;
    return;
  }
  const connection = (page[EVENTS_CONN] = { handler });
  const dispatch: EventHandler = (name, data) => connection.handler(name, data);
  const shared =
    typeof SharedWorker !== "undefined" &&
    new URLSearchParams(location.search).get("eventsTransport") !== "legacy";
  if (!shared) return directSse(clientId, eventNames, dispatch);

  let host: SharedWorkerHost;
  try {
    host = ensureHost();
  } catch {
    return directSse(clientId, eventNames, dispatch);
  }
  let fallback = false;
  const joinPayload = () => ({
    type: "events-join",
    page: clientId,
    apiPrefix: deviceApiPrefix(),
    wsUrl: controlWsUrl(),
    eventNames: [...eventNames],
  });
  const fail = () => {
    if (fallback) return;
    fallback = true;
    clearTimeout(timer);
    host.onReady.delete(onReady);
    host.onError.delete(fail);
    if (host.eventHandler === dispatch) host.eventHandler = undefined;
    if (!host.channels.size && !host.eventHandler) releaseHost();
    directSse(clientId, eventNames, dispatch);
  };
  const onReady = () => {
    if (fallback) return;
    clearTimeout(timer);
    host.worker.port.postMessage(joinPayload());
  };
  host.eventHandler = dispatch;
  host.onError.add(fail);
  const timer = setTimeout(() => {
    if (!host.ready) fail();
  }, 8000);
  if (host.ready) onReady();
  else host.onReady.add(onReady);

  globalThis.addEventListener("pagehide", () => {
    if (!fallback) root[WORKER_STATE]?.worker.port.postMessage({ type: "events-leave" });
  });
  globalThis.addEventListener("pageshow", (event) => {
    if ((event as PageTransitionEvent).persisted && !fallback)
      root[WORKER_STATE]?.worker.port.postMessage(joinPayload());
  });
}

class SharedSocket implements TerminalSocket {
  readyState: number = WebSocket.CONNECTING;
  onopen: ((event: Event) => void) | null = null;
  onmessage: TerminalSocket["onmessage"] = null;
  onclose: TerminalSocket["onclose"] = null;
  private fallback?: WebSocket;
  private timer: ReturnType<typeof setTimeout>;
  private wasOpened = false;
  private readonly id = crypto.getRandomValues(new Uint32Array(4)).join("-");
  private readonly url: URL;
  constructor(url: URL) {
    this.url = url;
    this.timer = setTimeout(() => this.ended(1006), 8000);
    try {
      const host = ensureHost();
      host.channels.set(this.id, this);
      host.worker.port.postMessage({
        type: "open",
        channel: this.id,
        url: url.href,
        projectId: url.searchParams.get("project"),
        sessionId: url.searchParams.get("session") ?? undefined,
      });
    } catch {
      queueMicrotask(() => this.ended(1006));
    }
  }
  opened() {
    if (this.readyState !== WebSocket.CONNECTING) return;
    clearTimeout(this.timer);
    this.wasOpened = true;
    this.readyState = WebSocket.OPEN;
    this.onopen?.(new Event("open"));
  }
  ended(code: number, allowFallback = true) {
    if (this.readyState === WebSocket.CLOSED || this.fallback) return;
    clearTimeout(this.timer);
    this.detach();
    if (!this.wasOpened && allowFallback) {
      console.warn("Shared terminal transport unavailable; using legacy WebSocket");
      const socket = (this.fallback = new WebSocket(this.url));
      socket.onopen = () => this.opened();
      socket.onmessage = (event) => this.onmessage?.(event);
      socket.onclose = (event) => {
        this.readyState = WebSocket.CLOSED;
        this.onclose?.(event);
      };
      return;
    }
    this.readyState = WebSocket.CLOSED;
    this.onclose?.(new CloseEvent("close", { code }));
  }
  private detach() {
    const host = root[WORKER_STATE];
    host?.worker.port.postMessage({ type: "close", channel: this.id });
    host?.channels.delete(this.id);
    if (host && !host.channels.size && !host.eventHandler) releaseHost();
  }
  send(data: string) {
    if (this.readyState !== WebSocket.OPEN) return;
    if (this.fallback) this.fallback.send(data);
    else root[WORKER_STATE]?.worker.port.postMessage({ type: "send", channel: this.id, data });
  }
  close() {
    if (this.readyState === WebSocket.CLOSED) return;
    clearTimeout(this.timer);
    this.detach();
    this.readyState = WebSocket.CLOSED;
    if (this.fallback) this.fallback.close();
    else queueMicrotask(() => this.onclose?.(new CloseEvent("close", { code: 1005 })));
  }
}

export function openRealtimeTerminalSocket(url: URL): TerminalSocket {
  const shared =
    typeof SharedWorker !== "undefined" &&
    new URLSearchParams(location.search).get("terminalTransport") !== "legacy";
  const resolved = new URL(deviceUrl(url));
  return shared ? new SharedSocket(resolved) : new WebSocket(resolved);
}

globalThis.addEventListener?.("pagehide", () => {
  const host = root[WORKER_STATE];
  if (!host) return;
  for (const channel of Array.from(host.channels.values())) channel.ended(1001, false);
});
