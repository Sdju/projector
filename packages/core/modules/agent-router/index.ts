export { BUILTIN_AUTO_ROUTER_ID, DEFAULT_AUTO_ROUTER, isBuiltinRouterId } from "./builtin.ts";
export { copyAgentRouter, normalizeAgentRouter, ROUTER_ID, ROUTER_LIMITS } from "./normalize.ts";
export type {
  AgentRouteDecision,
  AgentRouter,
  AgentRouterCandidate,
  AgentRouterCondition,
  AgentRouterEvaluation,
  AgentRouterOption,
  AgentRouterPreference,
  AgentRouterRule,
  AgentRouterStrategy,
  AgentRouterTier,
  AgentRouterUnknownQuota,
  AgentTaskComplexity,
  AgentTaskSignals,
} from "./types.ts";
