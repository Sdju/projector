import { useProjects } from "../../project/index.ts";
import type { AgentControl } from "../model/types.ts";

/** Controls the role and router editors render; same shape a chat already uses. */
export type RoleControl = AgentControl;
export type RoleControlOption = AgentControl["options"][number];

/** Reads the same endpoint as a chat; roles/routers must not import the chat module. */
export async function readControls(agent: string, projectId: string): Promise<RoleControl[]> {
  const response = await fetch(
    `/api/agent/controls?backend=${encodeURIComponent(agent)}&projectId=${encodeURIComponent(projectId)}`,
    { cache: "no-store" },
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error((data as { error?: string }).error || "Не удалось получить настройки агента");
  return Array.isArray(data.controls) ? (data.controls as RoleControl[]) : [];
}

let projectLoad: Promise<string> | undefined;

/** Controls need a project folder for external agents; the first project is enough for a preset. */
export function firstProjectId(): Promise<string> {
  projectLoad ??= (async () => {
    const projects = useProjects();
    if (!projects.projects.value.length) await projects.load();
    return projects.projects.value[0]?.id ?? "";
  })().catch(() => "");
  return projectLoad;
}
