import type {
  AgentRouter,
  AgentRouterCandidate,
  AgentRouterCondition,
  AgentRouterOption,
  AgentRouterPreference,
  AgentRouterRule,
  AgentRouterStrategy,
  AgentRouterTier,
  AgentTaskComplexity,
} from "./types.ts";
import { isBuiltinRouterId } from "./builtin.ts";

export const ROUTER_ID = /^[a-z][a-z0-9-]{1,39}$/;
const ENTRY_ID = /^[a-z][a-z0-9-]{0,39}$/;

export const ROUTER_LIMITS = {
  name: 80,
  description: 400,
  candidates: 16,
  options: 16,
  rules: 24,
  tags: 12,
  tag: 40,
  patterns: 16,
  pattern: 100,
  roles: 16,
  selection: 16,
  selectionKey: 64,
  selectionValue: 300,
  quotaModelId: 120,
  label: 80,
  maxCooldownSeconds: 86_400,
} as const;

const STRATEGIES = new Set<AgentRouterStrategy>(["smart", "priority", "cheapest", "quota"]);
const TIERS = new Set<AgentRouterTier>(["fast", "balanced", "deep"]);
const COMPLEXITIES = new Set<AgentTaskComplexity>(["low", "medium", "high"]);

function stringList(value: unknown, maxItems: number, maxLen: number): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value.slice(0, maxItems)) {
    if (typeof item !== "string") continue;
    const clean = item.trim().slice(0, maxLen);
    if (!clean || out.includes(clean)) continue;
    out.push(clean);
  }
  return out.length ? out : undefined;
}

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
  const tier = TIERS.has(row.tier as AgentRouterTier) ? (row.tier as AgentRouterTier) : undefined;
  const tags = stringList(row.tags, ROUTER_LIMITS.tags, ROUTER_LIMITS.tag);
  const weight = row.weight === undefined ? undefined : finiteNumber(row.weight, -100, 100);
  if (row.weight !== undefined && weight === undefined) return undefined;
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
    ...(tier ? { tier } : {}),
    ...(tags ? { tags } : {}),
    ...(weight !== undefined ? { weight } : {}),
    ...(quotaModelId ? { quotaModelId } : {}),
    ...(minRemainingPercent !== undefined ? { minRemainingPercent } : {}),
    ...(minBalance !== undefined ? { minBalance } : {}),
  };
}

function normalizeCondition(value: unknown): AgentRouterCondition | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const condition: AgentRouterCondition = {};
  if (typeof row.hasImages === "boolean") condition.hasImages = row.hasImages;
  if (typeof row.hasFiles === "boolean") condition.hasFiles = row.hasFiles;
  const minChars = finiteNumber(row.minChars, 0, 10_000_000);
  if (minChars !== undefined) condition.minChars = Math.floor(minChars);
  const maxChars = finiteNumber(row.maxChars, 0, 10_000_000);
  if (maxChars !== undefined) condition.maxChars = Math.floor(maxChars);
  const minContextTokens = finiteNumber(row.minContextTokens, 0, 10_000_000);
  if (minContextTokens !== undefined) condition.minContextTokens = Math.floor(minContextTokens);
  const patterns = stringList(row.patterns, ROUTER_LIMITS.patterns, ROUTER_LIMITS.pattern);
  if (patterns) condition.patterns = patterns;
  const roles = stringList(row.roles, ROUTER_LIMITS.roles, 40);
  if (roles) condition.roles = roles;
  if (Array.isArray(row.complexity)) {
    const levels = [
      ...new Set(
        row.complexity.filter((item): item is AgentTaskComplexity =>
          COMPLEXITIES.has(item as AgentTaskComplexity),
        ),
      ),
    ];
    if (levels.length) condition.complexity = levels;
  }
  return Object.keys(condition).length ? condition : undefined;
}

function normalizePreference(value: unknown): AgentRouterPreference | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const prefer: AgentRouterPreference = {};
  const candidates = stringList(row.candidates, ROUTER_LIMITS.candidates, 40);
  if (candidates) prefer.candidates = candidates;
  const backends = stringList(row.backends, ROUTER_LIMITS.candidates, 40);
  if (backends) prefer.backends = backends;
  if (Array.isArray(row.tiers)) {
    const tiers = [
      ...new Set(
        row.tiers.filter((item): item is AgentRouterTier => TIERS.has(item as AgentRouterTier)),
      ),
    ];
    if (tiers.length) prefer.tiers = tiers;
  }
  const tags = stringList(row.tags, ROUTER_LIMITS.tags, ROUTER_LIMITS.tag);
  if (tags) prefer.tags = tags;
  return Object.keys(prefer).length ? prefer : undefined;
}

function normalizeRule(value: unknown, index: number): AgentRouterRule | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : `rule-${index + 1}`;
  if (!ENTRY_ID.test(id)) return undefined;
  const name =
    typeof row.name === "string" && row.name.trim()
      ? row.name.trim().slice(0, ROUTER_LIMITS.label)
      : undefined;
  const when = normalizeCondition(row.when);
  const prefer = normalizePreference(row.prefer);
  if (!when || !prefer) return undefined;
  return {
    id,
    ...(name ? { name } : {}),
    when,
    prefer,
    ...(row.require === true ? { require: true } : {}),
  };
}

function normalizeOption(value: unknown, index: number): AgentRouterOption | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : `opt-${index + 1}`;
  if (!ENTRY_ID.test(id)) return undefined;
  const name =
    typeof row.name === "string" && row.name.trim()
      ? row.name.trim().slice(0, ROUTER_LIMITS.label)
      : id;
  const enabled = row.enabled !== false;
  const rawRouterId = typeof row.routerId === "string" ? row.routerId.trim() : "";
  if (rawRouterId && !ROUTER_ID.test(rawRouterId)) return undefined;
  const backend =
    typeof row.backend === "string" && row.backend.trim()
      ? row.backend.trim().slice(0, 40)
      : undefined;
  const selection = normalizeSelection(row.selection);
  if (selection?.provider !== undefined) {
    const [providerId] = selection.provider.split(":");
    if (!providerId?.trim()) return undefined;
  }
  const tier = TIERS.has(row.tier as AgentRouterTier) ? (row.tier as AgentRouterTier) : undefined;
  const when = row.when !== undefined ? normalizeCondition(row.when) : undefined;
  if (!rawRouterId && !backend && !tier) return undefined;
  return {
    id,
    name,
    enabled,
    ...(rawRouterId ? { routerId: rawRouterId } : {}),
    ...(backend ? { backend } : {}),
    ...(selection ? { selection } : {}),
    ...(tier ? { tier } : {}),
    ...(when ? { when } : {}),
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
  const autoDiscover = row.autoDiscover === true || isBuiltinRouterId(id);

  let options: AgentRouterOption[] | undefined;
  if (row.options !== undefined) {
    if (!Array.isArray(row.options) || row.options.length > ROUTER_LIMITS.options) return undefined;
    const list: AgentRouterOption[] = [];
    const optIds = new Set<string>();
    for (const [index, item] of row.options.entries()) {
      const opt = normalizeOption(item, index);
      if (!opt || optIds.has(opt.id)) return undefined;
      optIds.add(opt.id);
      list.push(opt);
    }
    if (list.length) options = list;
  }

  const rawCandidates = Array.isArray(row.candidates) ? row.candidates : [];
  if (rawCandidates.length > ROUTER_LIMITS.candidates) return undefined;
  if (rawCandidates.length === 0 && !autoDiscover && !options?.length) return undefined;

  const candidates: AgentRouterCandidate[] = [];
  const candidateIds = new Set<string>();
  for (const [index, item] of rawCandidates.entries()) {
    const candidate = normalizeCandidate(item, index);
    if (!candidate || candidateIds.has(candidate.id)) return undefined;
    candidateIds.add(candidate.id);
    candidates.push(candidate);
  }

  let rules: AgentRouterRule[] | undefined;
  if (row.rules !== undefined) {
    if (!Array.isArray(row.rules) || row.rules.length > ROUTER_LIMITS.rules) return undefined;
    const list: AgentRouterRule[] = [];
    const ruleIds = new Set<string>();
    for (const [index, item] of row.rules.entries()) {
      const rule = normalizeRule(item, index);
      if (!rule || ruleIds.has(rule.id)) return undefined;
      ruleIds.add(rule.id);
      list.push(rule);
    }
    if (list.length) rules = list;
  }

  return {
    id,
    name,
    ...(description ? { description } : {}),
    ...(isBuiltinRouterId(id) ? { builtin: true } : {}),
    ...(autoDiscover ? { autoDiscover: true } : {}),
    strategy,
    ...(row.unknownQuota ? { unknownQuota: row.unknownQuota } : {}),
    ...(cooldownSeconds !== undefined ? { cooldownSeconds: Math.floor(cooldownSeconds) } : {}),
    candidates,
    ...(options ? { options } : {}),
    ...(rules ? { rules } : {}),
  };
}

export function copyAgentRouter(router: AgentRouter): AgentRouter {
  return {
    ...router,
    candidates: router.candidates.map((candidate) => ({
      ...candidate,
      ...(candidate.selection ? { selection: { ...candidate.selection } } : {}),
      ...(candidate.tags ? { tags: [...candidate.tags] } : {}),
    })),
    ...(router.options
      ? {
          options: router.options.map((opt) => ({
            ...opt,
            ...(opt.selection ? { selection: { ...opt.selection } } : {}),
            ...(opt.when
              ? {
                  when: {
                    ...opt.when,
                    ...(opt.when.patterns ? { patterns: [...opt.when.patterns] } : {}),
                    ...(opt.when.roles ? { roles: [...opt.when.roles] } : {}),
                    ...(opt.when.complexity ? { complexity: [...opt.when.complexity] } : {}),
                  },
                }
              : {}),
          })),
        }
      : {}),
    ...(router.rules
      ? {
          rules: router.rules.map((rule) => ({
            ...rule,
            when: {
              ...rule.when,
              ...(rule.when.patterns ? { patterns: [...rule.when.patterns] } : {}),
              ...(rule.when.roles ? { roles: [...rule.when.roles] } : {}),
              ...(rule.when.complexity ? { complexity: [...rule.when.complexity] } : {}),
            },
            prefer: {
              ...rule.prefer,
              ...(rule.prefer.candidates ? { candidates: [...rule.prefer.candidates] } : {}),
              ...(rule.prefer.backends ? { backends: [...rule.prefer.backends] } : {}),
              ...(rule.prefer.tiers ? { tiers: [...rule.prefer.tiers] } : {}),
              ...(rule.prefer.tags ? { tags: [...rule.prefer.tags] } : {}),
            },
          })),
        }
      : {}),
  };
}
