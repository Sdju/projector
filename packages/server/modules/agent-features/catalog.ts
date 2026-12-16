import {
  createAgentFeatureCatalog,
  type AgentFeature,
} from "@ai-projector/core/modules/agent-features/index.ts";
import { hotState } from "../hot-state/index.ts";

/**
 * The features this server offers and the agents it can give them to. Both are filled by the
 * composition (`server/app/features.ts`), so this module never names a concrete ability or agent.
 */
export const agentFeatureCatalog = hotState("projectorAgentFeatureCatalog", () =>
  createAgentFeatureCatalog(),
);

export interface FeatureAgent {
  /** Backend id (`projector`, `claude-code`, `codex`, …). */
  id: string;
  label: string;
  builtin?: boolean;
  nativePromptOnly?: boolean;
}

const THIN_CLIENT_REASON =
  "Недоступно в режиме тонкого клиента: агент не получает инъекцию инструкций в промпт";

const agents = hotState("projectorFeatureAgents", () => new Map<string, FeatureAgent>());

export function featureAgentIsBuiltin(id: string): boolean {
  return agents.get(id)?.builtin === true;
}

export function featureDisabledReason(feature: AgentFeature, agentId: string): string | undefined {
  if (feature.externalOnly && agents.get(agentId)?.builtin)
    return "Доступно только сторонним агентам";
  if (feature.requiresPromptInjection && agents.get(agentId)?.nativePromptOnly)
    return THIN_CLIENT_REASON;
  return undefined;
}

export const registerAgentFeature = (feature: AgentFeature): void =>
  agentFeatureCatalog.register(feature);

export function registerFeatureAgent(agent: FeatureAgent): void {
  agents.set(agent.id, agent);
}

/** Replaces the whole list, so an agent that disappeared does not stay in the feature settings. */
export function replaceFeatureAgents(list: readonly FeatureAgent[]): void {
  agents.clear();
  for (const agent of list) agents.set(agent.id, agent);
}

export function featureAgents(): FeatureAgent[] {
  return [...agents.values()];
}

export function hasFeatureAgent(id: string): boolean {
  return agents.has(id);
}

export { type AgentFeature };
