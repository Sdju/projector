import { shallowRef } from "vue";
import type { CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";

export const focusBlock = shallowRef<{ project: string; id: string; blockId: string }>();
export const changes = new EventTarget();
function canvasUrl(project: string, id?: string, suffix = ""): string {
  return (
    "/api/projects/" +
    encodeURIComponent(project) +
    "/canvases" +
    (id ? "/" + encodeURIComponent(id) : "") +
    suffix
  );
}

/** Every response that is a document also reaches the open tabs of this window at once. */
async function send<T>(project: string, url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Canvas недоступен");
  if (data.id) changes.dispatchEvent(new CustomEvent(project, { detail: data }));
  return data;
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function canvasRequest<T = CanvasDocument>(
  project: string,
  id?: string,
  body?: unknown,
): Promise<T> {
  return send<T>(
    project,
    canvasUrl(project, id),
    body === undefined ? { cache: "no-store" } : json(id ? "PUT" : "POST", body),
  );
}

export function canvasHistory(project: string, id: string) {
  return send<{ revision: number; title: string; runs: Record<string, string> }[]>(
    project,
    canvasUrl(project, id, "/history"),
    { cache: "no-store" },
  );
}

/** Key-level write of document data; does not conflict with a base revision of the blocks. */
export function canvasDataRequest(
  project: string,
  id: string,
  body: { baseRevision: number; set?: Record<string, unknown>; remove?: string[] },
  options?: { keepalive?: boolean },
): Promise<CanvasDocument> {
  return send<CanvasDocument>(project, canvasUrl(project, id, "/data"), {
    ...json("PATCH", body),
    ...(options?.keepalive ? { keepalive: true } : {}),
  });
}

type Revision = Pick<CanvasDocument, "id" | "revision"> & { projectId: string };

/** Coalesce notifications and allow the initiating window to apply the HTTP response first. */
export function subscribeCanvas(
  project: string,
  stale: (change: Revision) => boolean,
  refresh: () => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending = new Map<string, Revision>();
  function changed(event: Event) {
    const data = (event as CustomEvent<Revision>).detail;
    if (data.projectId !== project || !stale(data)) return;
    if ((pending.get(data.id)?.revision ?? 0) < data.revision) pending.set(data.id, data);
    timer ??= setTimeout(() => {
      timer = undefined;
      const needed = [...pending.values()].some(stale);
      pending.clear();
      if (needed) refresh();
    }, 50);
  }
  window.addEventListener("projector:canvas-changed", changed);
  window.addEventListener("projector:events-open", refresh);
  window.addEventListener("focus", refresh);
  return () => {
    clearTimeout(timer);
    window.removeEventListener("projector:canvas-changed", changed);
    window.removeEventListener("projector:events-open", refresh);
    window.removeEventListener("focus", refresh);
  };
}
