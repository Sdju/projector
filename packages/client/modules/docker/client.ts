import { confirmDialog } from "../../common/utilities/dialog.ts";

export async function dockerRequest<T>(
  path = "",
  projectId?: string,
  method = "GET",
  body?: unknown,
  query: Record<string, string> = {},
): Promise<T> {
  const params = new URLSearchParams(query);
  if (projectId) params.set("projectId", projectId);
  const response = await fetch(`/api/docker${path}?${params}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Ошибка Docker");
  return data;
}

export function confirmDockerAction(
  title: string,
  action: "remove" | "down",
  context: string,
  target?: string,
): Promise<boolean> {
  return confirmDialog({
    title: `${title}?`,
    message: "Volumes сохраняются.",
    details: [
      { label: "Контекст", value: context, mono: true },
      { label: "Объект", value: target ?? "—", mono: true },
    ],
    confirmLabel: action === "remove" ? "Удалить" : "Остановить",
    tone: "danger",
  });
}
