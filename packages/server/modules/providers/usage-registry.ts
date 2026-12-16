import type { ProviderKindInfo } from "./types.ts";
import { hotState } from "../hot-state/index.ts";

export interface ProviderUsageQuota {
  modelId: string;
  remaining: string | null;
  total: string | null;
  unit: string | null;
  percent: number | null;
  status: string | null;
}

/** Time window of a subscription allowance (5 hours / week / month). */
export interface ProviderUsageWindow {
  name: string;
  label: string;
  usedPercent: number;
  resetsAt: number | null;
  limited: boolean;
}

/** Расход и квоты провайдера; это не остаток кошелька. */
export interface ProviderUsage {
  status: "ready" | "unavailable";
  period: { from: string; to: string } | null;
  currency: string | null;
  spend: string | null;
  quotas: ProviderUsageQuota[];
  /** Optional in plugin resolvers; `normalizeUsage` always fills `[]`. */
  windows?: ProviderUsageWindow[];
  plan: string | null;
  credits: { total: number; remaining: number } | null;
  checkedAt: number;
  message: string | null;
}

export interface ProviderUsageContext {
  id: string;
  name: string;
  kind: string;
  url: string;
  apiKey: string;
  signal: AbortSignal;
}

/** Читатель расхода одного вида провайдера. */
export interface ProviderUsageResolver {
  kind: string;
  title?: string;
  description?: string;
  /** URL and model offered when a provider of this kind is added. */
  url?: string;
  model?: string;
  /** Package that contributed the resolver; absent for built-in kinds. */
  plugin?: string;
  read(context: ProviderUsageContext): Promise<ProviderUsage> | ProviderUsage;
}

const resolvers = hotState(
  "projectorUsageResolvers",
  () => new Map<string, ProviderUsageResolver>(),
);

export function registerProviderUsage(resolver: ProviderUsageResolver): () => void {
  const registered = resolvers.get(resolver.kind);
  // Built-ins may reload on HMR; only two owners (involving a plugin) are a conflict.
  if (registered && (registered.plugin || resolver.plugin))
    throw new Error(`Расход вида уже занят: ${resolver.kind}`);
  resolvers.set(resolver.kind, resolver);
  return () => {
    if (resolvers.get(resolver.kind) === resolver) resolvers.delete(resolver.kind);
  };
}

export function providerUsageResolver(kind: string): ProviderUsageResolver | undefined {
  return resolvers.get(kind);
}

export function providerUsageKinds(): ProviderKindInfo[] {
  return [...resolvers.values()]
    .map((resolver) => ({
      kind: resolver.kind,
      title: resolver.title ?? resolver.kind,
      ...(resolver.description ? { description: resolver.description } : {}),
      ...(resolver.url ? { url: resolver.url } : {}),
      ...(resolver.model ? { model: resolver.model } : {}),
      ...(resolver.plugin ? { plugin: resolver.plugin } : {}),
    }))
    .sort((left, right) => left.title.localeCompare(right.title));
}
