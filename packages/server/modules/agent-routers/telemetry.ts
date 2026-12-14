import type {
  AgentRouter,
  AgentRouterCandidate,
} from "@ai-projector/core/modules/agent-router/index.ts";
import { assertAgentRunnable, isAgentAvailable, isAgentBackend } from "../agent/index.ts";
import {
  envFallbackFromProcess,
  providerBalance,
  providerUsage,
  resolveOpenAIProvider,
  type ProviderBalance,
  type ProviderUsage,
  type ResolvedOpenAIProvider,
} from "../providers/index.ts";
import type { RouteTaskContext } from "./strategy.ts";
import type { AgentRouterDependencies } from "./route.ts";

import { readAgentUsageLimits } from "../agent-usage/index.ts";
import { recordAgentLimits } from "../usage-analytics/index.ts";

async function readLimits(id: string) {
  const value = await readAgentUsageLimits(id);
  recordAgentLimits(id, value);
  return value;
}

const TELEMETRY_READ_MS = 3_000;

export type PreparedCandidate =
  | {
      candidate: AgentRouterCandidate;
      resolvedProvider?: ResolvedOpenAIProvider;
    }
  | {
      candidate: AgentRouterCandidate;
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
  const checkRunnable =
    dependencies.assertRunnable ??
    ((id: string, projectId?: string) => {
      assertAgentRunnable(id, projectId);
      if (!isAgentAvailable(id)) throw new Error("Программа агента не установлена");
    });
  const allowedBackends = context.allowedBackends ? new Set(context.allowedBackends) : undefined;

  return Promise.all(
    candidateList.map(async (candidate): Promise<PreparedCandidate> => {
      if (allowedBackends && !allowedBackends.has(candidate.backend)) {
        return {
          candidate,
          error: `агент «${candidate.backend}» недоступен в этом контексте`,
        };
      }
      if (!checkBackend(candidate.backend)) {
        return { candidate, error: `агент «${candidate.backend}» не зарегистрирован` };
      }
      try {
        checkRunnable(candidate.backend, context.projectId);
      } catch (error) {
        return { candidate, error: errorText(error) };
      }
      if (candidate.backend !== "projector") return { candidate };
      const providerSpec = candidate.selection?.provider?.trim() ?? "";
      if (!providerSpec) return { candidate, error: "для Projector не указан provider:model" };
      const { providerId, model } = providerParts(providerSpec);
      try {
        const resolvedProvider = await resolveProvider({
          providerId,
          model,
          strict: true,
          fallback: envFallbackFromProcess(),
        });
        return {
          candidate,
          resolvedProvider,
        };
      } catch (error) {
        return { candidate, error: errorText(error) };
      }
    }),
  );
}

export async function readRouterTelemetry(
  router: AgentRouter,
  prepared: readonly PreparedCandidate[],
  dependencies: AgentRouterDependencies,
): Promise<{
  limits: Map<string, unknown>;
  usages: Map<string, ProviderUsage | undefined>;
  balances: Map<string, ProviderBalance | undefined>;
}> {
  const needBalance = router.candidates.some((item) => item.minBalance !== undefined);
  const providerIds = [
    ...new Set(
      prepared.flatMap((item) =>
        "error" in item || !item.resolvedProvider ? [] : [item.resolvedProvider.id],
      ),
    ),
  ];

  const usages = new Map<string, ProviderUsage | undefined>();
  const balances = new Map<string, ProviderBalance | undefined>();
  const limits = new Map<string, unknown>();
  const external = new Set(
    prepared.flatMap((item) =>
      "error" in item || item.resolvedProvider ? [] : [item.candidate.backend],
    ),
  );
  await Promise.all([
    ...[...external].map(async (id) => {
      limits.set(id, await withTimeout(() => (dependencies.agentLimits ?? readLimits)(id)));
    }),
    ...providerIds.map(async (providerId) => {
      const read = dependencies.usage ?? providerUsage;
      usages.set(providerId, await withTimeout(() => read(providerId)));
    }),
    ...(needBalance
      ? providerIds.map(async (providerId) => {
          const read = dependencies.balance ?? providerBalance;
          balances.set(providerId, await withTimeout(() => read(providerId)));
        })
      : []),
  ]);
  return { usages, balances, limits };
}
