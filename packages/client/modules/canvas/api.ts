import type { CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";

export const changes = new EventTarget();
export async function canvasRequest<T = CanvasDocument>(
  project: string,
  id?: string,
  body?: unknown,
): Promise<T> {
  const url =
    "/api/projects/" +
    encodeURIComponent(project) +
    "/canvases" +
    (id ? "/" + encodeURIComponent(id) : "");
  const response = await fetch(
    url,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: id ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Canvas недоступен");
  if (data.id) changes.dispatchEvent(new CustomEvent(project, { detail: data }));
  return data;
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
