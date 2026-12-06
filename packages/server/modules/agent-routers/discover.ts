import type { AgentRouterCandidate } from "@ai-projector/core/modules/agent-router/index.ts";
import { listAgentBackends } from "../agent/index.ts";
import { envFallbackFromProcess, loadStoredProviders } from "../providers/index.ts";

/**
 * Discovers executable candidates from all enabled Projector provider models and registered
 * external agent backends so the built-in `auto` router works out of the box.
 */
export async function discoverAvailableCandidates(
  projectId?: string,
  allowedBackends?: readonly string[],
): Promise<AgentRouterCandidate[]> {
  const allowed = allowedBackends ? new Set(allowedBackends) : undefined;
  const candidates: AgentRouterCandidate[] = [];
  const seen = new Set<string>();

  const push = (candidate: AgentRouterCandidate) => {
    if (seen.has(candidate.id)) return;
    seen.add(candidate.id);
    candidates.push(candidate);
  };

  if (!allowed || allowed.has("projector")) {
    const stored = await loadStoredProviders(envFallbackFromProcess());
    for (const provider of stored.providers) {
      if (!provider.enabled || !provider.url.trim()) continue;
      for (const model of provider.models) {
        const alias = model.alias.trim();
        if (!alias) continue;
        const safeId = `auto-${provider.id}-${alias}`
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "-")
          .slice(0, 40);
        push({
          id: safeId || `auto-p-${candidates.length + 1}`,
          label: `${provider.name} · ${alias}`,
          backend: "projector",
          selection: { provider: `${provider.id}:${alias}` },
        });
      }
    }
  }

  for (const backend of listAgentBackends(projectId)) {
    if (backend.id === "projector") continue;
    if (allowed && !allowed.has(backend.id)) continue;
    const safeId = `auto-${backend.id}`
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .slice(0, 40);
    push({
      id: safeId || `auto-a-${candidates.length + 1}`,
      label: backend.label,
      backend: backend.id,
    });
  }

  return candidates;
}
