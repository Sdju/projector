import type { AgentBackendId } from "./backend.ts";
import { hotState } from "../hot-state/index.ts";

export const { stopping, starting } = hotState("projectorAgentLaunchState", () => ({
  stopping: new Set<AgentBackendId>(),
  starting: new Map<Promise<unknown>, AgentBackendId>(),
}));

export function assertAgentStarting(id: AgentBackendId | undefined): void {
  if (id && stopping.has(id)) throw new Error(`Агент недоступен: ${id}`);
}
