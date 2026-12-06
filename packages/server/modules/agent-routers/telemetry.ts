import type {
  AgentRouter,
  AgentRouterCandidate,
} from "@ai-projector/core/modules/agent-router/index.ts";
import type { ProviderModelInfo } from "@ai-projector/core/modules/providers/index.ts";
import { assertAgentRunnable, isAgentBackend } from "../agent/index.ts";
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
import type { RouteTaskContext } from "./heuristics.ts";
import { blendedCostPer1M } from "./scoring.ts";
import type { AgentRouterDependencies } from "./route.ts";

const TELEMETRY_READ_MS = 3_000;

export type PreparedCandidate =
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

export async function prepareCandidates(
  candidateList: readonly AgentRouterCandidate[],
  context: RouteTaskContext,
  dependencies: AgentRouterDependencies,
): Promise<PreparedCandidate[]> {
  const resolveProvider = dependencies.resolveProvider ?? resolveOpenAIProvider;
  const checkBackend = dependencies.isBackend ?? isAgentBackend;
  const checkRunnable = dependencies.assertRunnable ?? assertAgentRunnable;
  const readCatalog =
    dependencies.catalog ??
    ((provider: ResolvedOpenAIProvider) =>
      providerModelCatalog({ ids: [provider.model, provider.modelName], kind: provider.kind }));
  const allowedBackends = context.allowedBackends ? new Set(context.allowedBackends) : undefined;

  return Promise.all(
    candidateList.map(async (candidate, index): Promise<PreparedCandidate> => {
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
}

export async function readRouterTelemetry(
  router: AgentRouter,
  prepared: readonly PreparedCandidate[],
  dependencies: AgentRouterDependencies,
): Promise<{
  usages: Map<string, ProviderUsage | undefined>;
  balances: Map<string, ProviderBalance | undefined>;
}> {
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
  return { usages, balances };
}
