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
