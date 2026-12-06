import type {
  AgentRouter,
  AgentRouterCandidate,
  AgentRouterRule,
  AgentRouterTier,
  AgentTaskComplexity,
  AgentTaskSignals,
} from "@ai-projector/core/modules/agent-router/index.ts";
import type { ProviderModelInfo } from "@ai-projector/core/modules/providers/index.ts";
import type { ProviderBalance, ProviderUsage, ResolvedOpenAIProvider } from "../providers/index.ts";
import { matchesPreference } from "./heuristics.ts";

const QUOTA_MAX_AGE_MS = 15 * 60_000;

export function percentText(value: number): string {
  return `${Math.round(value * 10) / 10}%`;
}

/**
 * Extracts remaining quota percentage for a candidate:
 * 1. Exact model quota match (by `quotaModelId`, upstream model id, or alias) — takes most restrictive.
 * 2. Fallback to provider-level `credits` even if `quotas` contains entries for other models.
 */
export function remainingPercentOf(
  usage: ProviderUsage | undefined,
  candidate: AgentRouterCandidate,
  resolved: ResolvedOpenAIProvider,
  now: number,
): number | undefined {
  if (
    !usage ||
    usage.status !== "ready" ||
    !Number.isFinite(usage.checkedAt) ||
    now - usage.checkedAt > QUOTA_MAX_AGE_MS
  ) {
    return undefined;
  }
  const quotaModelId = candidate.quotaModelId;
  const names = quotaModelId ? [quotaModelId] : [resolved.model, resolved.modelName];
  const matching = usage.quotas.filter((quota) => names.includes(quota.modelId));
  if (matching.length) {
    const values = matching.map((quota) => quota.percent);
    if (values.some((value) => value === null)) return undefined;
    return Math.min(...(values as number[]));
  }
  if (!quotaModelId && usage.credits && usage.credits.total > 0) {
    return Math.max(0, Math.min(100, (usage.credits.remaining / usage.credits.total) * 100));
  }
  return undefined;
}

export function balanceNumberOf(balance: ProviderBalance | undefined): {
  amount?: number;
  currency?: string;
} {
  if (!balance || balance.status !== "ready" || !balance.entries.length) return {};
  const first = balance.entries[0]!;
  const parsed = Number(first.total);
  if (!Number.isFinite(parsed)) return {};
  return { amount: parsed, currency: first.currency || undefined };
}

export function blendedCostPer1M(
  resolved?: ResolvedOpenAIProvider,
  info?: ProviderModelInfo,
): number | undefined {
  const price = resolved?.price ?? info?.price;
  if (!price) return undefined;
  if (typeof price.input !== "number" || typeof price.output !== "number") return undefined;
  return Math.round(((price.input * 3 + price.output) / 4) * 1000) / 1000;
}

function desiredTierFor(complexity: AgentTaskComplexity): AgentRouterTier {
  if (complexity === "high") return "deep";
  if (complexity === "medium") return "balanced";
  return "fast";
}

function inferTier(
  candidate: AgentRouterCandidate,
  resolved?: ResolvedOpenAIProvider,
  info?: ProviderModelInfo,
): AgentRouterTier {
  if (candidate.tier) return candidate.tier;
  const modelText =
    `${candidate.selection?.provider ?? ""} ${candidate.selection?.model ?? ""} ${resolved?.model ?? ""}`.toLowerCase();
  if (
    /opus|o1|o3|r1|max|pro|reasoning|codex/.test(modelText) ||
    info?.capabilities?.includes("reasoning") ||
    candidate.backend === "claude-code" ||
    candidate.backend === "codex"
  ) {
    return "deep";
  }
  if (/mini|flash|haiku|nano|lite|turbo|small/.test(modelText)) return "fast";
  return "balanced";
}

function tierAffinity(tier: AgentRouterTier, desired: AgentRouterTier): number {
  if (tier === desired) return 30;
  if (desired === "balanced") return tier === "deep" ? 14 : 10;
  if (tier === "balanced") return 12;
  return -10;
}

export function scoreCandidate(input: {
  router: AgentRouter;
  candidate: AgentRouterCandidate;
  index: number;
  signals: AgentTaskSignals;
  softRules: readonly AgentRouterRule[];
  resolvedProvider?: ResolvedOpenAIProvider;
  modelInfo?: ProviderModelInfo;
  remainingPercent?: number;
  balanceAmount?: number;
  balanceCurrency?: string;
  estimatedCostPer1M?: number;
}): { score: number; reason: string } {
  const {
    router,
    candidate,
    index,
    signals,
    softRules,
    resolvedProvider,
    modelInfo,
    remainingPercent,
    balanceAmount,
    balanceCurrency,
    estimatedCostPer1M,
  } = input;
  let score = (candidate.weight ?? 0) - index * 0.5;
  const reasons: string[] = [];

  for (const rule of softRules) {
    if (matchesPreference(candidate, rule.prefer)) {
      score += 50;
      reasons.push(`правило «${rule.name ?? rule.id}»`);
    }
  }

  const contextLimit = resolvedProvider?.contextTokens ?? modelInfo?.contextTokens;
  if (contextLimit && signals.estimatedTokens > contextLimit * 0.85) {
    score -= 80;
    reasons.push(`контекст ~${signals.estimatedTokens} > окна ${contextLimit}`);
  }
  if (signals.hasImages && modelInfo?.capabilities) {
    if (modelInfo.capabilities.includes("vision")) {
      score += 25;
      reasons.push("поддержка vision");
    } else {
      score -= 60;
      reasons.push("нет vision");
    }
  }

  if (router.strategy === "priority") {
    score += (router.candidates.length - index) * 10;
    if (!reasons.length) reasons.push(`приоритет ${index + 1}`);
  } else if (router.strategy === "smart") {
    const tier = inferTier(candidate, resolvedProvider, modelInfo);
    score += tierAffinity(tier, desiredTierFor(signals.complexity));
    reasons.push(`сложность ${signals.complexity} → ${tier}`);
    if (remainingPercent !== undefined) {
      score += (remainingPercent / 100) * 15;
      reasons.push(`квота ${percentText(remainingPercent)}`);
    }
  } else if (router.strategy === "cheapest") {
    if (estimatedCostPer1M !== undefined) {
      score += Math.max(0, 60 - Math.min(60, estimatedCostPer1M * 4));
      reasons.push(`~$${estimatedCostPer1M}/1M`);
    } else {
      reasons.push("цена неизвестна");
    }
  } else if (router.strategy === "quota") {
    if (remainingPercent !== undefined) {
      score += remainingPercent;
      reasons.push(`квота ${percentText(remainingPercent)}`);
    } else if (balanceAmount !== undefined) {
      score += Math.min(50, balanceAmount);
      reasons.push(`баланс ${balanceAmount}${balanceCurrency ? ` ${balanceCurrency}` : ""}`);
    } else {
      reasons.push("квота неизвестна");
    }
  }

  return {
    score: Math.round(score * 100) / 100,
    reason: reasons.join(", ") || `приоритет ${index + 1}`,
  };
}
