/**
 * Shared contract types for standalone Agent Routers: reusable, deterministic routing profiles
 * that pick an execution backend and model/selection for a task based on heuristics, rules,
 * capabilities, quotas, balances and cooldowns.
 */

export type AgentRouterStrategy = "smart" | "priority" | "cheapest" | "quota";
export type AgentRouterUnknownQuota = "allow" | "skip";
export type AgentRouterTier = "fast" | "balanced" | "deep";
export type AgentTaskComplexity = "low" | "medium" | "high";

export interface AgentRouterCandidate {
  id: string;
  label?: string;
  /** Target execution agent id (`projector`, `claude-code`, `codex`, `opencode`, ...). */
  backend: string;
  /** Control values applied to this backend (`provider`, `model`, `thinking`, `effort`, ...). */
  selection?: Record<string, string>;
  tier?: AgentRouterTier;
  tags?: string[];
  weight?: number;
  quotaModelId?: string;
  minRemainingPercent?: number;
  minBalance?: number;
}

export interface AgentRouterCondition {
  hasImages?: boolean;
  hasFiles?: boolean;
  minChars?: number;
  maxChars?: number;
  minContextTokens?: number;
  patterns?: string[];
  roles?: string[];
  complexity?: AgentTaskComplexity[];
}

export interface AgentRouterPreference {
  candidates?: string[];
  backends?: string[];
  tiers?: AgentRouterTier[];
  tags?: string[];
}

export interface AgentRouterRule {
  id: string;
  name?: string;
  when: AgentRouterCondition;
  prefer: AgentRouterPreference;
  /** When true, candidates outside `prefer` are excluded rather than just down-ranked. */
  require?: boolean;
}

export interface AgentRouterOption {
  id: string;
  name: string;
  enabled: boolean;
  /** Delegate to another configured router when this option is selected. */
  routerId?: string;
  /** Or target a specific backend (and optional selection). */
  backend?: string;
  selection?: Record<string, string>;
  /** Or auto-pick from discovered agents/models of this tier. */
  tier?: AgentRouterTier;
  /** Optional task condition; omitted means this option matches any task as a general fallback. */
  when?: AgentRouterCondition;
}

export interface AgentRouter {
  id: string;
  name: string;
  description?: string;
  /** Built-in router shipped with Projector: configurable and resettable, never deleted. */
  builtin?: boolean;
  /** Automatically discover available backends and provider models when no explicit candidates match. */
  autoDiscover?: boolean;
  strategy: AgentRouterStrategy;
  unknownQuota?: AgentRouterUnknownQuota;
  cooldownSeconds?: number;
  candidates: AgentRouterCandidate[];
  /** Ordered list of pre-selected routing options (routers, agents, or auto tiers) evaluated top-down. */
  options?: AgentRouterOption[];
  rules?: AgentRouterRule[];
}

export interface AgentTaskSignals {
  chars: number;
  estimatedTokens: number;
  hasImages: boolean;
  hasFiles: boolean;
  fileCount: number;
  complexity: AgentTaskComplexity;
  complexityReasons: string[];
  matchedRules: string[];
}

export interface AgentRouterEvaluation {
  candidateId: string;
  label?: string;
  backend: string;
  provider?: string;
  eligible: boolean;
  score: number;
  reason: string;
  remainingPercent?: number;
  balance?: number;
  currency?: string;
  estimatedCostPer1M?: number;
  cooldownUntil?: number;
}

export interface AgentRouteDecision {
  routerId: string;
  routerName: string;
  strategy: AgentRouterStrategy;
  signals: AgentTaskSignals;
  chosen: {
    candidateId: string;
    label?: string;
    optionId?: string;
    optionName?: string;
    delegatedRouterId?: string;
    backend: string;
    provider?: string;
    selection: Record<string, string>;
    reason: string;
    score: number;
  };
  fallbacks: Array<{
    candidateId: string;
    backend: string;
    provider?: string;
    reason: string;
  }>;
  evaluations: AgentRouterEvaluation[];
}
