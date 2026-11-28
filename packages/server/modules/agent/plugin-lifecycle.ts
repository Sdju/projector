import { liveHostedBackends, stopBackendRuns } from "./agent-runs.ts";
import { stopBackendJobs } from "./jobs.ts";
import { starting, stopping } from "./launch-state.ts";
import { isAgentBackend } from "./registry.ts";

/** The caller commits the registry change before releasing the launch gate. */
export async function stopPluginAgents(
  ids: Iterable<string>,
  unregister: () => void,
): Promise<void> {
  const backends = new Set(ids);
  if (!backends.size) return unregister();
  for (const id of backends) stopping.add(id);
  try {
    await Promise.allSettled(
      [...starting].filter(([, backend]) => backends.has(backend)).map(([pending]) => pending),
    );
    // Jobs own their terminal state. Mark them as stopping before cancelling any remaining runs.
    await stopBackendJobs(backends);
    await stopBackendRuns(backends);
    unregister();
  } finally {
    for (const id of backends) stopping.delete(id);
  }
}

/** A package may have disappeared while Projector was offline. Recover its scope before deciding. */
export async function stopUnavailableHostedAgents(
  prepare: (backend: string) => Promise<void>,
): Promise<void> {
  const unavailable: string[] = [];
  for (const backend of await liveHostedBackends()) {
    if (isAgentBackend(backend)) continue;
    await prepare(backend);
    if (!isAgentBackend(backend)) unavailable.push(backend);
  }
  await stopPluginAgents(unavailable, () => {});
}
