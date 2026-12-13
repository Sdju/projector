export const ROUTER_STRATEGIES = ["pace", "cascade", "ordered", "utility"] as const;
export type AgentRouterStrategy = (typeof ROUTER_STRATEGIES)[number];
export type AgentRouterUnknownQuota = "allow" | "skip";
export interface AgentRouterCandidate {
  id: string;
  label?: string;
  /** Target execution agent id (`projector`, `claude-code`, `codex`, `opencode`, ...). */
  backend: string;
  /** Control values applied to this backend (`provider`, `model`, `thinking`, `effort`, ...). */
  selection?: Record<string, string>;
  quotaModelId?: string;
  minRemainingPercent?: number;
  minBalance?: number;
}

export interface AgentRouter {
  id: string;
  name: string;
  description?: string;
  strategy: AgentRouterStrategy;
  unknownQuota?: AgentRouterUnknownQuota;
  cooldownSeconds?: number;
  candidates: AgentRouterCandidate[];
}
export interface AgentRouterEvaluation {
  candidateId: string;
  label?: string;
  backend: string;
  provider?: string;
  eligible: boolean;
  reason: string;
  remainingPercent?: number;
  balance?: number;
  currency?: string;
  cooldownUntil?: number;
}

export interface AgentRouteDecision {
  routerId: string;
  routerName: string;
  strategy: AgentRouterStrategy;
  chosen: {
    candidateId: string;
    label?: string;
    backend: string;
    provider?: string;
    selection: Record<string, string>;
    reason: string;
  };
  fallbacks: Array<{
    candidateId: string;
    backend: string;
    provider?: string;
    reason: string;
  }>;
  evaluations: AgentRouterEvaluation[];
}
