import type { ProcessSnapshot } from "./contract.ts";

/** One-shot handoff of projects that were active right before an explicit Projector restart. */
export const RESTART_PROJECTS_ENV = "PROJECTOR_RESTART_PROJECTS";

export interface RestartProjectEntry {
  projectId: string;
  commandId?: string;
}

/** Captures every actively running/starting scenario; idle, stopped, and errored ones are excluded. */
export function captureRunningProjects(
  snapshots: readonly ProcessSnapshot[],
): RestartProjectEntry[] {
  const seen = new Set<string>();
  const entries: RestartProjectEntry[] = [];
  for (const snapshot of snapshots) {
    if (snapshot.status !== "running" && snapshot.status !== "starting") continue;
    if (!snapshot.projectId) continue;
    const key = `${snapshot.projectId}\u0000${snapshot.commandId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(
      snapshot.commandId
        ? { projectId: snapshot.projectId, commandId: snapshot.commandId }
        : { projectId: snapshot.projectId },
    );
  }
  return entries;
}

export function serializeRestartProjects(
  entries: readonly RestartProjectEntry[],
): string | undefined {
  return entries.length > 0 ? JSON.stringify(entries) : undefined;
}

export function parseRestartProjects(raw: string | undefined): RestartProjectEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const entries: RestartProjectEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const { projectId, commandId } = item as { projectId?: unknown; commandId?: unknown };
      if (typeof projectId !== "string" || !projectId) continue;
      const command = typeof commandId === "string" && commandId ? commandId : undefined;
      const key = `${projectId}\u0000${command ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push(command ? { projectId, commandId: command } : { projectId });
    }
    return entries;
  } catch {
    return [];
  }
}
