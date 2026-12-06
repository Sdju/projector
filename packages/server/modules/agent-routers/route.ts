import type {
  AgentRouteDecision,
  AgentRouter,
  AgentRouterCandidate,
  AgentRouterEvaluation,
} from "@ai-projector/core/modules/agent-router/index.ts";
import type { ProviderModelInfo } from "@ai-projector/core/modules/providers/index.ts";
import { HttpError } from "../http/index.ts";
import type {
  ProviderBalance,
  ProviderUsage,
  resolveOpenAIProvider,
  ResolvedOpenAIProvider,
} from "../providers/index.ts";
import { candidateCooldownKey, candidateCooldownUntil } from "./cooldown.ts";
import { discoverAvailableCandidates } from "./discover.ts";
import { analyzeTaskSignals, matchesPreference, type RouteTaskContext } from "./heuristics.ts";
import { resolveBySortedOptions } from "./options-route.ts";
import { balanceNumberOf, percentText, remainingPercentOf, scoreCandidate } from "./scoring.ts";
import { readAgentRouter } from "./store.ts";
import { prepareCandidates, readRouterTelemetry } from "./telemetry.ts";

export interface ResolvedRouteTarget {
  candidate: AgentRouterCandidate;
  backend: string;
  selection: Record<string, string>;
  resolvedProvider?: ResolvedOpenAIProvider;
  modelInfo?: ProviderModelInfo;
  remainingPercent?: number;
  balance?: number;
  currency?: string;
  estimatedCostPer1M?: number;
  score: number;
  reason: string;
}

export interface ResolvedAgentRoute {
  router: AgentRouter;
  targets: ResolvedRouteTarget[];
  decision: AgentRouteDecision;
}

export interface AgentRouterDependencies {
  resolveProvider?: typeof resolveOpenAIProvider;
  usage?: (providerId: string) => Promise<ProviderUsage>;
  balance?: (providerId: string) => Promise<ProviderBalance>;
  catalog?: (provider: ResolvedOpenAIProvider) => Promise<Record<string, ProviderModelInfo>>;
  readRouter?: (id: string) => Promise<AgentRouter | undefined>;
  discoverCandidates?: (
    projectId?: string,
    allowedBackends?: readonly string[],
  ) => Promise<AgentRouterCandidate[]>;
  isBackend?: (id: string) => boolean;
  assertRunnable?: (id: string, projectId?: string) => void;
  cooldownUntil?: (key: string, now: number) => number | undefined;
  now?: () => number;
}

function ineligible(
  candidate: AgentRouterCandidate,
  reason: string,
  extra: Partial<AgentRouterEvaluation> = {},
): AgentRouterEvaluation {
  const providerSpec = candidate.selection?.provider;
  return {
    candidateId: candidate.id,
    ...(candidate.label ? { label: candidate.label } : {}),
    backend: candidate.backend,
    ...(providerSpec ? { provider: providerSpec } : {}),
    eligible: false,
    score: -Infinity,
    reason,
    ...extra,
  };
}

/**
 * Resolves a router into an ordered list of executable targets plus a full explainable decision.
 * Uses only fast deterministic heuristics, rules, provider metadata, quotas, balances and cooldowns.
 */
export async function resolveAgentRoute(
  routerOrId: AgentRouter | string,
  context: RouteTaskContext,
  dependencies: AgentRouterDependencies = {},
): Promise<ResolvedAgentRoute> {
  const loadRouter = dependencies.readRouter ?? readAgentRouter;
  const router = typeof routerOrId === "string" ? await loadRouter(routerOrId) : routerOrId;
  if (!router) throw new HttpError(404, `Роутер «${String(routerOrId)}» не найден`);
  return resolveRouterInternal(router, context, dependencies, new Set([router.id]));
}

async function resolveRouterInternal(
  router: AgentRouter,
  context: RouteTaskContext,
  dependencies: AgentRouterDependencies,
  visited: Set<string>,
): Promise<ResolvedAgentRoute> {
  const signals = analyzeTaskSignals(context, router.rules ?? []);
  const discover = dependencies.discoverCandidates ?? discoverAvailableCandidates;
  let cachedDiscovered: AgentRouterCandidate[] | undefined;
  const discoveredCandidates = async () =>
    (cachedDiscovered ??= await discover(context.projectId, context.allowedBackends));

  if (router.options?.length) {
    const byOptions = await resolveBySortedOptions({
      router,
      context,
      signals,
      discoveredCandidates,
      dependencies,
      visited,
      resolveNested: resolveRouterInternal,
      resolveDirect: resolveDirectCandidates,
    });
    if (byOptions) return byOptions;
  }

  const candidates = router.candidates.length
    ? router.candidates
    : router.autoDiscover
      ? await discoveredCandidates()
      : [];
  return resolveDirectCandidates(router, candidates, context, dependencies);
}

async function resolveDirectCandidates(
  router: AgentRouter,
  candidateList: AgentRouterCandidate[],
  context: RouteTaskContext,
  dependencies: AgentRouterDependencies,
): Promise<ResolvedAgentRoute> {
  const readCooldown = dependencies.cooldownUntil ?? candidateCooldownUntil;
  const now = dependencies.now ?? Date.now;
  const signals = analyzeTaskSignals(context, router.rules ?? []);
  const activeRules = (router.rules ?? []).filter((rule) => signals.matchedRules.includes(rule.id));
  const requiredRules = activeRules.filter((rule) => rule.require === true);
  const softRules = activeRules.filter((rule) => rule.require !== true);

  const prepared = await prepareCandidates(candidateList, context, dependencies);
  const { usages, balances } = await readRouterTelemetry(router, prepared, dependencies);

  const currentTime = now();
  const evaluations: AgentRouterEvaluation[] = [];
  const targets: ResolvedRouteTarget[] = [];

  for (const item of prepared) {
    const { candidate, index } = item;
    if ("error" in item) {
      evaluations.push(ineligible(candidate, item.error));
      continue;
    }
    const cooldownKey = candidateCooldownKey(candidate.backend, candidate.selection);
    const cooldownUntil = readCooldown(cooldownKey, currentTime);
    if (cooldownUntil !== undefined) {
      const leftSec = Math.max(1, Math.ceil((cooldownUntil - currentTime) / 1_000));
      evaluations.push(
        ineligible(candidate, `cooldown после лимита (${leftSec}с)`, { cooldownUntil }),
      );
      continue;
    }
    const failedRequired = requiredRules.find((rule) => !matchesPreference(candidate, rule.prefer));
    if (failedRequired) {
      evaluations.push(
        ineligible(candidate, `исключён правилом «${failedRequired.name ?? failedRequired.id}»`),
      );
      continue;
    }

    let remainingPercent: number | undefined;
    let balanceAmount: number | undefined;
    let balanceCurrency: string | undefined;

    if (item.resolvedProvider) {
      remainingPercent = remainingPercentOf(
        usages.get(item.resolvedProvider.id),
        candidate,
        item.resolvedProvider,
        currentTime,
      );
      if (
        remainingPercent === undefined &&
        router.unknownQuota === "skip" &&
        (candidate.minRemainingPercent !== undefined || router.strategy === "quota")
      ) {
        evaluations.push(ineligible(candidate, "квота неизвестна или устарела"));
        continue;
      }
      if (
        remainingPercent !== undefined &&
        candidate.minRemainingPercent !== undefined &&
        remainingPercent < candidate.minRemainingPercent
      ) {
        evaluations.push(
          ineligible(
            candidate,
            `квота ${percentText(remainingPercent)} < ${percentText(candidate.minRemainingPercent)}`,
            { remainingPercent },
          ),
        );
        continue;
      }
      const bal = balanceNumberOf(balances.get(item.resolvedProvider.id));
      balanceAmount = bal.amount;
      balanceCurrency = bal.currency;
      if (
        balanceAmount !== undefined &&
        candidate.minBalance !== undefined &&
        balanceAmount < candidate.minBalance
      ) {
        evaluations.push(
          ineligible(candidate, `баланс ${balanceAmount} < ${candidate.minBalance}`, {
            balance: balanceAmount,
            ...(balanceCurrency ? { currency: balanceCurrency } : {}),
          }),
        );
        continue;
      }
    }

    const { score, reason } = scoreCandidate({
      router,
      candidate,
      index,
      signals,
      softRules,
      resolvedProvider: item.resolvedProvider,
      modelInfo: item.modelInfo,
      remainingPercent,
      balanceAmount,
      balanceCurrency,
      estimatedCostPer1M: item.estimatedCostPer1M,
    });
    const selection = { ...(candidate.selection ?? {}) };
    const providerSpec = candidate.selection?.provider;

    targets.push({
      candidate,
      backend: candidate.backend,
      selection,
      ...(item.resolvedProvider ? { resolvedProvider: item.resolvedProvider } : {}),
      ...(item.modelInfo ? { modelInfo: item.modelInfo } : {}),
      ...(remainingPercent !== undefined ? { remainingPercent } : {}),
      ...(balanceAmount !== undefined ? { balance: balanceAmount } : {}),
      ...(balanceCurrency ? { currency: balanceCurrency } : {}),
      ...(item.estimatedCostPer1M !== undefined
        ? { estimatedCostPer1M: item.estimatedCostPer1M }
        : {}),
      score,
      reason,
    });

    evaluations.push({
      candidateId: candidate.id,
      ...(candidate.label ? { label: candidate.label } : {}),
      backend: candidate.backend,
      ...(providerSpec ? { provider: providerSpec } : {}),
      eligible: true,
      score,
      reason,
      ...(remainingPercent !== undefined ? { remainingPercent } : {}),
      ...(balanceAmount !== undefined ? { balance: balanceAmount } : {}),
      ...(balanceCurrency ? { currency: balanceCurrency } : {}),
      ...(item.estimatedCostPer1M !== undefined
        ? { estimatedCostPer1M: item.estimatedCostPer1M }
        : {}),
    });
  }

  targets.sort((a, b) => b.score - a.score);
  if (!targets.length) {
    const detail = evaluations
      .map((entry) => `${entry.candidateId}: ${entry.reason}`)
      .join("; ")
      .slice(0, 1_000);
    throw new HttpError(
      409,
      `Роутер «${router.name}»: нет доступных исполнителей${detail ? ` (${detail})` : ""}`,
    );
  }

  const chosen = targets[0]!;
  return {
    router,
    targets,
    decision: {
      routerId: router.id,
      routerName: router.name,
      strategy: router.strategy,
      signals,
      chosen: {
        candidateId: chosen.candidate.id,
        ...(chosen.candidate.label ? { label: chosen.candidate.label } : {}),
        backend: chosen.backend,
        ...(chosen.selection.provider ? { provider: chosen.selection.provider } : {}),
        selection: chosen.selection,
        reason: chosen.reason,
        score: chosen.score,
      },
      fallbacks: targets.slice(1).map((target) => ({
        candidateId: target.candidate.id,
        backend: target.backend,
        ...(target.selection.provider ? { provider: target.selection.provider } : {}),
        reason: target.reason,
      })),
      evaluations,
    },
  };
}
