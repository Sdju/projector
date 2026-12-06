import type {
  AgentRouteDecision,
  AgentRouter,
  AgentRouterCandidate,
  AgentRouterEvaluation,
} from "@ai-projector/core/modules/agent-router/index.ts";
import type { ProviderModelInfo } from "@ai-projector/core/modules/providers/index.ts";
import { assertAgentRunnable, isAgentBackend } from "../agent/index.ts";
import { HttpError } from "../http/index.ts";
import {
  envFallbackFromProcess,
  providerBalance,
  providerModelCatalog,
  providerUsage,
  resolveOpenAIProvider,
  type ProviderBalance,
  type ProviderUsage,
  type ResolvedOpenAIProvider,
} from "../providers/index.ts";
import { candidateCooldownKey, candidateCooldownUntil } from "./cooldown.ts";
import { analyzeTaskSignals, matchesPreference, type RouteTaskContext } from "./heuristics.ts";
import {
  balanceNumberOf,
  blendedCostPer1M,
  percentText,
  remainingPercentOf,
  scoreCandidate,
} from "./scoring.ts";
import { readAgentRouter } from "./store.ts";

const TELEMETRY_READ_MS = 3_000;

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
  isBackend?: (id: string) => boolean;
  assertRunnable?: (id: string, projectId?: string) => void;
  cooldownUntil?: (key: string, now: number) => number | undefined;
  now?: () => number;
}

type PreparedCandidate =
  | {
      candidate: AgentRouterCandidate;
      index: number;
      resolvedProvider?: ResolvedOpenAIProvider;
      modelInfo?: ProviderModelInfo;
      estimatedCostPer1M?: number;
    }
  | {
      candidate: AgentRouterCandidate;
      index: number;
      error: string;
    };

function providerParts(value: string): { providerId: string; model: string } {
  const [providerId, ...rest] = value.split(":");
  return { providerId: providerId?.trim() ?? "", model: rest.join(":").trim() };
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/\s+/g, " ")
    .slice(0, 300);
}

async function withTimeout<T>(
  read: () => Promise<T>,
  ms = TELEMETRY_READ_MS,
): Promise<T | undefined> {
  let timer: Parameters<typeof clearTimeout>[0] | undefined;
  try {
    return await Promise.race([
      read().catch(() => undefined),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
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
  const router = typeof routerOrId === "string" ? await readAgentRouter(routerOrId) : routerOrId;
  if (!router) throw new HttpError(404, `Роутер «${String(routerOrId)}» не найден`);

  const resolveProvider = dependencies.resolveProvider ?? resolveOpenAIProvider;
  const checkBackend = dependencies.isBackend ?? isAgentBackend;
  const checkRunnable = dependencies.assertRunnable ?? assertAgentRunnable;
  const readCooldown = dependencies.cooldownUntil ?? candidateCooldownUntil;
  const now = dependencies.now ?? Date.now;
  const readCatalog =
    dependencies.catalog ??
    ((provider: ResolvedOpenAIProvider) =>
      providerModelCatalog(provider.kind, [provider.model, provider.modelName], provider.url));

  const signals = analyzeTaskSignals(context, router.rules ?? []);
  const activeRules = (router.rules ?? []).filter((rule) => signals.matchedRules.includes(rule.id));
  const requiredRules = activeRules.filter((rule) => rule.require === true);
  const softRules = activeRules.filter((rule) => rule.require !== true);
  const allowedBackends = context.allowedBackends ? new Set(context.allowedBackends) : undefined;

  const prepared = await Promise.all(
    router.candidates.map(async (candidate, index): Promise<PreparedCandidate> => {
      if (allowedBackends && !allowedBackends.has(candidate.backend)) {
        return {
          candidate,
          index,
          error: `агент «${candidate.backend}» недоступен в этом контексте`,
        };
      }
      if (!checkBackend(candidate.backend)) {
        return { candidate, index, error: `агент «${candidate.backend}» не зарегистрирован` };
      }
      try {
        checkRunnable(candidate.backend, context.projectId);
      } catch (error) {
        return { candidate, index, error: errorText(error) };
      }
      if (candidate.backend !== "projector") return { candidate, index };
      const providerSpec = candidate.selection?.provider?.trim() ?? "";
      if (!providerSpec)
        return { candidate, index, error: "для Projector не указан provider:model" };
      const { providerId, model } = providerParts(providerSpec);
      try {
        const resolvedProvider = await resolveProvider({
          providerId,
          model,
          strict: true,
          fallback: envFallbackFromProcess(),
        });
        const catalog = await withTimeout(() => readCatalog(resolvedProvider), 800);
        const modelInfo =
          catalog?.[resolvedProvider.model] ?? catalog?.[resolvedProvider.modelName];
        return {
          candidate,
          index,
          resolvedProvider,
          modelInfo,
          estimatedCostPer1M: blendedCostPer1M(resolvedProvider, modelInfo),
        };
      } catch (error) {
        return { candidate, index, error: errorText(error) };
      }
    }),
  );

  const needUsage =
    router.strategy === "quota" ||
    router.strategy === "smart" ||
    router.candidates.some((item) => item.minRemainingPercent !== undefined);
  const needBalance =
    router.strategy === "quota" || router.candidates.some((item) => item.minBalance !== undefined);
  const providerIds = [
    ...new Set(
      prepared.flatMap((item) =>
        "error" in item || !item.resolvedProvider ? [] : [item.resolvedProvider.id],
      ),
    ),
  ];

  const usages = new Map<string, ProviderUsage | undefined>();
  const balances = new Map<string, ProviderBalance | undefined>();
  await Promise.all([
    ...(needUsage
      ? providerIds.map(async (providerId) => {
          const read = dependencies.usage ?? providerUsage;
          usages.set(providerId, await withTimeout(() => read(providerId)));
        })
      : []),
    ...(needBalance
      ? providerIds.map(async (providerId) => {
          const read = dependencies.balance ?? providerBalance;
          balances.set(providerId, await withTimeout(() => read(providerId)));
        })
      : []),
  ]);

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
