import {
  normalizeRoleSnapshot,
  roleDisplayName,
  type AgentRoleSnapshot,
} from "@ai-projector/core/modules/agent-role/index.ts";

/** A tab parameter is a string; the snapshot travels as JSON and is parsed by the view. */
export function roleParam(role: AgentRoleSnapshot): string {
  return JSON.stringify(role);
}

export function roleFromParam(value: unknown): AgentRoleSnapshot | undefined {
  if (typeof value !== "string") return undefined;
  try {
    return normalizeRoleSnapshot(JSON.parse(value));
  } catch {
    return undefined;
  }
}

/**
 * Strip label of a chat tab: a pinned title (fork, history) wins; otherwise the role name so a
 * new role chat does not flash the agent label before `onTitle` runs.
 */
export function chatTabLabel(params: { title?: string; role?: string }, fallback: string): string {
  const pinned = params.title?.trim();
  if (pinned) return pinned;
  const role = roleFromParam(params.role);
  return role ? roleDisplayName(role) : fallback;
}
