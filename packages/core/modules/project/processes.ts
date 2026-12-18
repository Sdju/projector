import type { ProcessSnapshot, ProcessStatus, Project } from "./contract.ts";

/** A process that is still owned by the runner, including one that is stopping. */
export function isProcessActive(status: ProcessStatus): boolean {
  return status === "running" || status === "starting" || status === "stopping";
}

/** A process that is currently being started or is serving. */
export function isProcessRunning(status: ProcessStatus): boolean {
  return status === "running" || status === "starting";
}

/** Snapshots known for a project, with the legacy single-runtime field as a fallback. */
export function projectProcesses(
  project: Pick<Project, "processes" | "runtime">,
): ProcessSnapshot[] {
  if (project.processes !== undefined) return project.processes;
  return project.runtime ? [project.runtime] : [];
}

/** The most recently started active process, or the latest snapshot when none is active. */
export function primaryProcess(processes: readonly ProcessSnapshot[]): ProcessSnapshot | undefined {
  const active = processes.filter((item) => isProcessActive(item.status));
  const pool = active.length ? active : processes;
  let primary: ProcessSnapshot | undefined;
  for (const item of pool) {
    if (!primary || (item.startedAt ?? "") >= (primary.startedAt ?? "")) primary = item;
  }
  return primary;
}

/** Inserts or replaces one scenario's snapshot, keeping other scenarios untouched. */
export function mergeProcessSnapshot(
  processes: readonly ProcessSnapshot[],
  snapshot: ProcessSnapshot,
): ProcessSnapshot[] {
  const isIdlePlaceholder = (item: ProcessSnapshot) =>
    snapshot.commandId !== null && item.commandId === null && item.status === "idle";
  const list = processes.filter((item) => !isIdlePlaceholder(item));
  const index = list.findIndex((item) =>
    snapshot.commandId !== null
      ? item.commandId === snapshot.commandId
      : item.commandId === null && item.terminalId === snapshot.terminalId,
  );
  if (index === -1) return [...list, snapshot];
  return list.map((item, position) => (position === index ? snapshot : item));
}
