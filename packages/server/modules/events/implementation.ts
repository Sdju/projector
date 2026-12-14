import type { IncomingMessage, ServerResponse } from "node:http";

import { isLocalRequest } from "../access/index.ts";
import { onProcessEvent } from "../processes/index.ts";

interface EventClient {
  write?: (event: string, data: unknown) => void;
  /** Legacy SSE clients kept in globalThis across Vite hot reloads. */
  res?: ServerResponse;
  id: string;
  /** Pages served by this stream besides `id`: a shared worker keeps one stream for all of them. */
  pages?: Set<string>;
  /** Loopback pages may receive values that must not travel over LAN, such as a shown secret. */
  local: boolean;
}

export interface EventStreamHandle {
  updatePages: (add: string[], remove: string[]) => void;
  close: () => void;
}

type CloseListener = (clientId: string) => void;

// Vite reloads the API modules without closing open event streams: keep the clients across reloads.
const host = globalThis as typeof globalThis & {
  projectorEvents?: {
    clients: Set<EventClient>;
    closeListeners: Set<CloseListener>;
    bound: boolean;
  };
};
const state = (host.projectorEvents ??= {
  clients: new Set<EventClient>(),
  closeListeners: new Set<CloseListener>(),
  bound: false,
});
const { clients: sseClients, closeListeners } = state;

export function bindEvents(): void {
  if (state.bound) return;
  state.bound = true;
  onProcessEvent((event, data) => broadcastEvent(event, data));
}

/**
 * Sends an event to every open stream; with `clientId` only to that page and `localOnly` to
 * loopback pages. Returns how many streams it wrote to.
 */
export function broadcastEvent(
  event: string,
  data: unknown,
  clientId?: string,
  localOnly = false,
): number {
  let sent = 0;
  for (const client of sseClients)
    if (
      (!localOnly || client.local) &&
      (!clientId || client.id === clientId || client.pages?.has(clientId))
    ) {
      if (client.write) client.write(event, data);
      else if (client.res && !client.res.writableEnded)
        client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      sent++;
    }
  return sent;
}

/** Called when a page's stream closes: owners of per-page resources release them. */
export function onEventClientClose(listener: CloseListener): () => void {
  closeListeners.add(listener);
  return () => {
    closeListeners.delete(listener);
  };
}

/** Registers a transport-agnostic event stream (SSE or shared WebSocket). */
export function attachEventStream(
  id: string,
  local: boolean,
  write: (event: string, data: unknown) => void,
): EventStreamHandle {
  bindEvents();
  const client: EventClient = { write, id, local };
  sseClients.add(client);
  let closed = false;
  return {
    updatePages(add: string[], remove: string[]) {
      if (closed) return;
      const pages = (client.pages ??= new Set());
      for (const pageId of add) if (pageId && pageId !== id) pages.add(pageId);
      for (const pageId of remove)
        if (pages.delete(pageId)) for (const listener of closeListeners) listener(pageId);
    },
    close() {
      if (closed) return;
      closed = true;
      sseClients.delete(client);
      for (const pageId of [client.id, ...(client.pages ?? [])])
        if (pageId) for (const listener of closeListeners) listener(pageId);
    },
  };
}

export function attachSse(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  res.write(":\n\n");
  const keepalive = setInterval(() => {
    if (!res.writableEnded) res.write(":\n\n");
  }, 25_000);
  keepalive.unref();
  const id = new URL(req.url ?? "/", "http://localhost").searchParams.get("client") ?? "";
  const stream = attachEventStream(id, isLocalRequest(req), (event, data) => {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  });
  req.on("close", () => {
    clearInterval(keepalive);
    stream.close();
  });
}

/**
 * Binds pages to the stream `stream` or releases them: what a page owns (file watchers) lives
 * as long as the stream, or until the page is removed. False when the stream is gone.
 */
export function updateEventPages(stream: string, add: string[], remove: string[]): boolean {
  const client = [...sseClients].find((item) => item.id === stream);
  if (!client) return false;
  const pages = (client.pages ??= new Set());
  for (const id of add) if (id !== stream) pages.add(id);
  for (const id of remove)
    if (pages.delete(id)) for (const listener of closeListeners) listener(id);
  return true;
}

export function notifyLauncherShow() {
  broadcastEvent("launcher-show", {});
}

/** Whether a page has an open event stream, directly or bound to a shared one. */
export function hasEventClient(clientId: string): boolean {
  return [...sseClients].some((item) => item.id === clientId || item.pages?.has(clientId));
}
