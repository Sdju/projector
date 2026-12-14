import type {
  AgentRouteDecision,
  AgentRouter,
  AgentRouterCandidate,
  AgentRouterEvaluation,
} from "@ai-projector/core/modules/agent-router/index.ts";
import {
  applyForcedQuotaOrder,
  matchingQuotaScope,
  normalizeForcedQuotaScopes,
} from "@ai-projector/core/modules/usage-analytics/index.ts";
import { agentUsageWindowPolicy } from "../agent/index.ts";
import { usageWindowsOf } from "../usage-analytics/index.ts";
import { HttpError } from "../http/index.ts";
import type {
  ProviderBalance,
  ProviderUsage,
  resolveOpenAIProvider,
  ResolvedOpenAIProvider,
} from "../providers/index.ts";
import { candidateCooldownKey, candidateCooldownUntil } from "./cooldown.ts";
import {
  strategies,
  type RouteChoice,
  type RouteStrategy,
  type RouteTaskContext,
} from "./strategy.ts";
import { balanceNumberOf, percentText, remainingPercentOf } from "./quota.ts";
import { providerPace, paceOf } from "./pace.ts";
import { readAgentRouter, readForcedQuotaScopes } from "./store.ts";
import { prepareCandidates, readRouterTelemetry } from "./telemetry.ts";

export interface ResolvedRouteTarget {
  candidate: AgentRouterCandidate;
  backend: string;
  selection: Record<string, string>;
  resolvedProvider?: ResolvedOpenAIProvider;
  remainingPercent?: number;
  balance?: number;
  currency?: string;
  reason: string;
}

export interface ResolvedAgentRoute {
  router: AgentRouter;
  targets: ResolvedRouteTarget[];
  decision: AgentRouteDecision;
}

export interface AgentRouterDependencies {
  resolveProvider?: typeof resolveOpenAIProvider;
  agentLimits?: (id: string) => Promise<unknown>;
  usage?: (providerId: string) => Promise<ProviderUsage>;
  balance?: (providerId: string) => Promise<ProviderBalance>;
  readRouter?: (id: string) => Promise<AgentRouter | undefined>;
  select?: RouteStrategy;
  isBackend?: (id: string) => boolean;
  assertRunnable?: (id: string, projectId?: string) => void;
  cooldownUntil?: (key: string, now: number) => number | undefined;
  now?: () => number;
  /** Last chosen candidate per router id, used for hysteresis. */
  lastChoices?: Map<string, string>;
  /** Dry runs read the last choice but do not replace it. */
  rememberChoice?: boolean;
  /** Quota families that beat the strategy; absent reads the saved list. */
  forcedScopes?: () => readonly string[] | Promise<readonly string[]>;
}

const lastChoices = new Map<string, string>();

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
    reason,
    ...extra,
  };
}

function agentPace(candidate: AgentRouterCandidate, value: unknown, now: number) {
  const windows = usageWindowsOf(value);
  const { definitions, select } = agentUsageWindowPolicy(candidate.backend);
  const selected = select?.(candidate.selection ?? {}, [...windows.keys()]);
  const applicable = selected ? [...windows].filter(([name]) => selected.includes(name)) : windows;
  const checkedAt = (value as { checkedAt?: number } | undefined)?.checkedAt;
  return paceOf(applicable, checkedAt, now, definitions);
}

/**
 * Resolves a router into an ordered list of executable targets plus a full explainable decision.
 */
export async function resolveAgentRoute(
  routerOrId: AgentRouter | string,
  context: RouteTaskContext,
  dependencies: AgentRouterDependencies = {},
): Promise<ResolvedAgentRoute> {
  const loadRouter = dependencies.readRouter ?? readAgentRouter;
  const router = typeof routerOrId === "string" ? await loadRouter(routerOrId) : routerOrId;
  if (!router)
    throw new HttpError(
      404,
      `Роутер «${typeof routerOrId === "string" ? routerOrId : routerOrId.id}» не найден`,
    );
  const readCooldown = dependencies.cooldownUntil ?? candidateCooldownUntil;
  const now = dependencies.now ?? Date.now;
  const prepared = await prepareCandidates(router.candidates, context, dependencies);
  const { usages, balances, limits } = await readRouterTelemetry(router, prepared, dependencies);

  const currentTime = now();
  const memory = dependencies.lastChoices ?? lastChoices;
  const previousId = memory.get(router.id);
  const evaluations: AgentRouterEvaluation[] = [];
  const eligible: ResolvedRouteTarget[] = [];
  const choices: RouteChoice[] = [];

  for (const item of prepared) {
    const { candidate } = item;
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
        candidate.minRemainingPercent !== undefined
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

    const pace = item.resolvedProvider
      ? providerPace(usages.get(item.resolvedProvider.id), remainingPercent, currentTime)
      : agentPace(candidate, limits.get(candidate.backend), currentTime);
    if (remainingPercent === 0 || (pace && "exhausted" in pace)) {
      evaluations.push(ineligible(candidate, pace?.reason ?? "Квота исчерпана"));
      continue;
    }
    const ordered = router.strategy === "ordered";
    if (!ordered && !pace && router.unknownQuota === "skip") {
      evaluations.push(ineligible(candidate, "График расхода неизвестен"));
      continue;
    }
    const reason = pace?.reason ?? (ordered ? "По порядку" : "Нет данных о графике · резерв");
    choices.push({
      id: candidate.id,
      backend: candidate.backend,
      selection: { ...candidate.selection },
      pace,
      ...(pace && "windows" in pace ? { windows: pace.windows } : {}),
      preferred: candidate.id === router.candidates[0]?.id,
      previous: candidate.id === previousId,
      remainingPercent,
      balance: balanceAmount,
    });
    const selection = { ...candidate.selection };
    const providerSpec = candidate.selection?.provider;

    eligible.push({
      candidate,
      backend: candidate.backend,
      selection,
      ...(item.resolvedProvider ? { resolvedProvider: item.resolvedProvider } : {}),
      ...(remainingPercent !== undefined ? { remainingPercent } : {}),
      ...(balanceAmount !== undefined ? { balance: balanceAmount } : {}),
      ...(balanceCurrency ? { currency: balanceCurrency } : {}),
      reason,
    });

    evaluations.push({
      candidateId: candidate.id,
      ...(candidate.label ? { label: candidate.label } : {}),
      backend: candidate.backend,
      ...(providerSpec ? { provider: providerSpec } : {}),
      eligible: true,
      reason,
      ...(remainingPercent !== undefined ? { remainingPercent } : {}),
      ...(balanceAmount !== undefined ? { balance: balanceAmount } : {}),
      ...(balanceCurrency ? { currency: balanceCurrency } : {}),
    });
  }

  if (!eligible.length) {
    const detail = evaluations
      .map((entry) => `${entry.candidateId}: ${entry.reason}`)
      .join("; ")
      .slice(0, 1_000);
    throw new HttpError(
      409,
      `Роутер «${router.name}»: нет доступных исполнителей${detail ? ` (${detail})` : ""}`,
    );
  }

  const select = dependencies.select ?? strategies[router.strategy];
  const strategyOrder = await select(choices, context);
  const byId = new Map(eligible.map((t) => [t.candidate.id, t]));
  if (
    strategyOrder.length !== eligible.length ||
    new Set(strategyOrder).size !== eligible.length ||
    strategyOrder.some((id) => !byId.has(id))
  )
    throw new HttpError(
      422,
      "Стратегия должна вернуть всех доступных исполнителей ровно по одному разу",
    );
  const forced = new Set(
    normalizeForcedQuotaScopes(await (dependencies.forcedScopes ?? readForcedQuotaScopes)()),
  );
  const forcedCandidates = new Set<string>();
  if (forced.size) {
    for (const target of eligible) {
      const { definitions, select: windowsOf } = agentUsageWindowPolicy(target.backend);
      const match = matchingQuotaScope(
        target.backend,
        target.selection,
        forced,
        definitions,
        windowsOf,
      );
      if (!match) continue;
      forcedCandidates.add(target.candidate.id);
      const reason = `Форсирован ${match.label}`;
      target.reason = reason;
      const evaluation = evaluations.find(
        (entry) => entry.candidateId === target.candidate.id && entry.eligible,
      );
      if (evaluation) evaluation.reason = reason;
    }
  }
  const order = applyForcedQuotaOrder(
    router.candidates.map((candidate) => candidate.id),
    strategyOrder,
    forcedCandidates,
  );
  const targets = order.map((id) => byId.get(id)!);
  const chosen = targets[0]!;
  if (dependencies.rememberChoice !== false) memory.set(router.id, chosen.candidate.id);
  return {
    router,
    targets,
    decision: {
      routerId: router.id,
      routerName: router.name,
      strategy: router.strategy,
      chosen: {
        candidateId: chosen.candidate.id,
        ...(chosen.candidate.label ? { label: chosen.candidate.label } : {}),
        backend: chosen.backend,
        ...(chosen.selection.provider ? { provider: chosen.selection.provider } : {}),
        selection: chosen.selection,
        reason: chosen.reason,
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
