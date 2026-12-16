import type { AgentRouterCandidate } from "@ai-projector/core/modules/agent-router/index.ts";

import type { ProviderBalance, ProviderUsage, ResolvedOpenAIProvider } from "../providers/index.ts";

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
  const windows = (usage.windows ?? []).filter(
    (window) => !window.resetsAt || window.resetsAt > now / 1000,
  );
  if (windows.length) {
    return Math.min(
      ...windows.map((window) =>
        window.limited ? 0 : Math.max(0, Math.min(100, 100 - window.usedPercent)),
      ),
    );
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
