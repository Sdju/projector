import type {
  AgentRouter,
  AgentRouterCandidate,
  AgentRouterOption,
  AgentTaskSignals,
} from "@ai-projector/core/modules/agent-router/index.ts";
import { matchesCondition, type RouteTaskContext } from "./heuristics.ts";
import type { AgentRouterDependencies, ResolvedAgentRoute } from "./route.ts";
import { readAgentRouter } from "./store.ts";

/**
 * Evaluates a router's ordered `options` (Herdr-style sorted pre-selected choices):
 * 1. First tries enabled options whose `when` matches the task (or has no `when`), strictly in sorted order.
 * 2. If none yields an available target, falls back to the remaining enabled options in sorted order.
 */
export async function resolveBySortedOptions(input: {
  router: AgentRouter;
  context: RouteTaskContext;
  signals: AgentTaskSignals;
  discoveredCandidates: () => Promise<AgentRouterCandidate[]>;
  dependencies: AgentRouterDependencies;
  visited: Set<string>;
  resolveNested: (
    router: AgentRouter,
    context: RouteTaskContext,
    dependencies: AgentRouterDependencies,
    visited: Set<string>,
  ) => Promise<ResolvedAgentRoute>;
  resolveDirect: (
    router: AgentRouter,
    candidates: AgentRouterCandidate[],
    context: RouteTaskContext,
    dependencies: AgentRouterDependencies,
  ) => Promise<ResolvedAgentRoute>;
}): Promise<ResolvedAgentRoute | undefined> {
  const { router, context, signals, discoveredCandidates, dependencies, visited } = input;
  const enabled = (router.options ?? []).filter((opt) => opt.enabled);
  if (!enabled.length) return undefined;

  const lower = (context.message ?? "").toLowerCase();
  const matched: AgentRouterOption[] = [];
  const rest: AgentRouterOption[] = [];

  for (const option of enabled) {
    if (!option.when || matchesCondition(option.when, signals, lower, context.roleId)) {
      matched.push(option);
    } else {
      rest.push(option);
    }
  }

  const ordered = [...matched, ...rest];
  const loadRouter = dependencies.readRouter ?? readAgentRouter;
  const skippedReasons: string[] = [];

  for (const option of ordered) {
    try {
      let result: ResolvedAgentRoute | undefined;

      if (option.routerId) {
        if (visited.has(option.routerId)) {
          skippedReasons.push(`${option.name}: цикл роутеров`);
          continue;
        }
        const nested = await loadRouter(option.routerId);
        if (!nested) {
          skippedReasons.push(`${option.name}: роутер «${option.routerId}» не найден`);
          continue;
        }
        const nextVisited = new Set(visited);
        nextVisited.add(nested.id);
        result = await input.resolveNested(nested, context, dependencies, nextVisited);
        return {
          ...result,
          router,
          decision: {
            ...result.decision,
            routerId: router.id,
            routerName: router.name,
            chosen: {
              ...result.decision.chosen,
              optionId: option.id,
              optionName: option.name,
              delegatedRouterId: nested.id,
              reason: `вариант «${option.name}» → ${nested.name}: ${result.decision.chosen.reason}`,
            },
          },
        };
      }

      if (option.backend) {
        const directCandidate: AgentRouterCandidate = {
          id: option.id,
          label: option.name,
          backend: option.backend,
          ...(option.selection ? { selection: option.selection } : {}),
          ...(option.tier ? { tier: option.tier } : {}),
        };
        result = await input.resolveDirect(router, [directCandidate], context, dependencies);
      } else if (option.tier) {
        const pool = router.candidates.length ? router.candidates : await discoveredCandidates();
        if (!pool.length) continue;
        const tieredRouter: AgentRouter = {
          ...router,
          rules: [
            ...(router.rules ?? []),
            {
              id: `opt-tier-${option.id}`,
              name: option.name,
              when: { minChars: 0 },
              prefer: { tiers: [option.tier] },
            },
          ],
        };
        result = await input.resolveDirect(tieredRouter, pool, context, dependencies);
      }

      if (result) {
        return {
          ...result,
          decision: {
            ...result.decision,
            chosen: {
              ...result.decision.chosen,
              optionId: option.id,
              optionName: option.name,
              reason: `вариант «${option.name}»: ${result.decision.chosen.reason}`,
            },
          },
        };
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      skippedReasons.push(`${option.name}: ${msg.slice(0, 120)}`);
    }
  }

  return undefined;
}
