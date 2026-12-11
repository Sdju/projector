import {
  ROUTER_STRATEGIES,
  type AgentRouter,
  type AgentRouterCandidate,
  type AgentRouterStrategy,
} from "./types.ts";

export const ROUTER_ID = /^[a-z][a-z0-9-]{1,39}$/;
const ENTRY_ID = /^[a-z][a-z0-9-]{0,39}$/;

export const ROUTER_LIMITS = {
  name: 80,
  description: 400,
  candidates: 16,
  selection: 16,
  selectionKey: 64,
  selectionValue: 300,
  quotaModelId: 120,
  label: 80,
  maxCooldownSeconds: 86_400,
} as const;

const STRATEGIES = new Set<AgentRouterStrategy>(ROUTER_STRATEGIES);
function normalizeSelection(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(
    0,
    ROUTER_LIMITS.selection,
  )) {
    if (typeof item !== "string") continue;
    const cleanKey = key.trim();
    const clean = item.trim();
    if (
      !cleanKey ||
      cleanKey.length > ROUTER_LIMITS.selectionKey ||
      !clean ||
      clean.length > ROUTER_LIMITS.selectionValue
    ) {
      continue;
    }
    out[cleanKey] = clean;
  }
  return Object.keys(out).length ? out : undefined;
}

function finiteNumber(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (value < min || value > max) return undefined;
  return value;
}

function normalizeCandidate(value: unknown, index: number): AgentRouterCandidate | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : `cand-${index + 1}`;
  if (!ENTRY_ID.test(id)) return undefined;
  const backend = typeof row.backend === "string" ? row.backend.trim().slice(0, 40) : "";
  if (!backend) return undefined;
  const label =
    typeof row.label === "string" && row.label.trim()
      ? row.label.trim().slice(0, ROUTER_LIMITS.label)
      : undefined;
  const selection = normalizeSelection(row.selection);
  if (selection?.provider !== undefined) {
    const [providerId] = selection.provider.split(":");
    if (!providerId?.trim()) return undefined;
  }
  const quotaModelId =
    typeof row.quotaModelId === "string" && row.quotaModelId.trim()
      ? row.quotaModelId.trim().slice(0, ROUTER_LIMITS.quotaModelId)
      : undefined;
  const minRemainingPercent =
    row.minRemainingPercent === undefined
      ? undefined
      : finiteNumber(row.minRemainingPercent, 0, 100);
  if (row.minRemainingPercent !== undefined && minRemainingPercent === undefined) return undefined;
  const minBalance =
    row.minBalance === undefined ? undefined : finiteNumber(row.minBalance, 0, 1_000_000);
  if (row.minBalance !== undefined && minBalance === undefined) return undefined;

  return {
    id,
    ...(label ? { label } : {}),
    backend,
    ...(selection ? { selection } : {}),
    ...(quotaModelId ? { quotaModelId } : {}),
    ...(minRemainingPercent !== undefined ? { minRemainingPercent } : {}),
    ...(minBalance !== undefined ? { minBalance } : {}),
  };
}

/** Validates a complete router definition; invalid candidates are rejected, not silently dropped. */
export function normalizeAgentRouter(value: unknown): AgentRouter | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" ? row.id.trim() : "";
  if (!ROUTER_ID.test(id)) return undefined;
  const name = typeof row.name === "string" ? row.name.trim().slice(0, ROUTER_LIMITS.name) : "";
  if (!name) return undefined;
  const description =
    typeof row.description === "string" && row.description.trim()
      ? row.description.trim().slice(0, ROUTER_LIMITS.description)
      : undefined;
  const strategy = STRATEGIES.has(row.strategy as AgentRouterStrategy)
    ? (row.strategy as AgentRouterStrategy)
    : undefined;
  if (!strategy) return undefined;
  if (
    row.unknownQuota !== undefined &&
    row.unknownQuota !== "allow" &&
    row.unknownQuota !== "skip"
  ) {
    return undefined;
  }
  const cooldownSeconds =
    row.cooldownSeconds === undefined
      ? undefined
      : finiteNumber(row.cooldownSeconds, 0, ROUTER_LIMITS.maxCooldownSeconds);
  if (row.cooldownSeconds !== undefined && cooldownSeconds === undefined) return undefined;
  if (row.autoDiscover || row.options || row.rules) return undefined;
  const rawCandidates = Array.isArray(row.candidates) ? row.candidates : [];
  if (rawCandidates.length > ROUTER_LIMITS.candidates) return undefined;
  if (!rawCandidates.length) return undefined;
  const candidates: AgentRouterCandidate[] = [];
  const candidateIds = new Set<string>();
  for (const [index, item] of rawCandidates.entries()) {
    const candidate = normalizeCandidate(item, index);
    if (!candidate || candidateIds.has(candidate.id)) return undefined;
    candidateIds.add(candidate.id);
    candidates.push(candidate);
  }

  return {
    id,
    name,
    ...(description ? { description } : {}),
    strategy,
    ...(row.unknownQuota ? { unknownQuota: row.unknownQuota } : {}),
    ...(cooldownSeconds !== undefined ? { cooldownSeconds: Math.floor(cooldownSeconds) } : {}),
    candidates,
  };
}

export function copyAgentRouter(router: AgentRouter): AgentRouter {
  return {
    ...router,
    candidates: router.candidates.map((c) => ({
      ...c,
      selection: c.selection ? { ...c.selection } : undefined,
    })),
  };
}
