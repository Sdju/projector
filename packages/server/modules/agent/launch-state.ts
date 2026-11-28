import type { AgentBackendId } from "./backend.ts";

const host = globalThis as typeof globalThis & {
  projectorAgentLaunchState?: {
    stopping: Set<AgentBackendId>;
    starting: Map<Promise<unknown>, AgentBackendId>;
  };
};
export const { stopping, starting } = (host.projectorAgentLaunchState ??= {
  stopping: new Set(),
  starting: new Map(),
});

export function assertAgentStarting(id: AgentBackendId | undefined): void {
  if (id && stopping.has(id)) throw new Error(`Агент недоступен: ${id}`);
}
