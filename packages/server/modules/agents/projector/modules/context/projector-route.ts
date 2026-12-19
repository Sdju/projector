import { defaultSettingsMiddleware, wrapLanguageModel } from "ai";
import type { AgentFailure } from "@ai-projector/core/modules/agent-failure/index.ts";
import type { AgentRunOptions } from "../../../../agent/index.ts";
import {
  candidateCooldownKey,
  markCandidateCooldown,
  resolveAgentRoute,
} from "../../../../agent-routers/index.ts";
import {
  chatProviderOptions,
  createChatModel,
  envFallbackFromProcess,
  quietThinkingBody,
  resolveOpenAIProvider,
  type ResolvedOpenAIProvider,
} from "../../../../providers/index.ts";
import { THINKING } from "./projector-controls.ts";
import type { ProjectorAnswerTarget } from "./projector-answer.ts";

export interface TurnRoutePlan {
  routerId?: string;
  routerName?: string;
  cooldownSeconds?: number;
  targets: ProjectorAnswerTarget[];
}

export async function resolveTurnRoute(options: AgentRunOptions): Promise<TurnRoutePlan> {
  const routerId = options.routerId || options.role?.routerId;
  if (routerId) {
    const routed = await resolveAgentRoute(
      routerId,
      {
        message: options.message,
        parts: options.parts,
        history: options.history,
        roleId: options.role?.roleId,
        projectId: options.projectId,
        allowedBackends: ["projector"],
      },
      { isBackend: (id) => id === "projector", assertRunnable: () => {} },
    );
    return {
      routerId,
      routerName: routed.router.name,
      cooldownSeconds: routed.router.cooldownSeconds,
      targets: routed.targets
        .filter((item) => item.resolvedProvider !== undefined)
        .map((item) => ({
          candidateId: item.candidate.id,
          label: item.candidate.label,
          resolved: item.resolvedProvider!,
          wantedThinking: item.selection[THINKING],
          reason: item.reason,
        })),
    };
  }
  const [providerId, ...rest] = (options.selection?.provider || options.providerId || "").split(
    ":",
  );
  const resolved = await resolveOpenAIProvider({
    providerId,
    model: rest.join(":"),
    fallback: envFallbackFromProcess(),
  });
  return { targets: [{ resolved }] };
}

export function quietModelFor(
  provider: ResolvedOpenAIProvider,
  automaticCompaction: boolean,
  sessionId?: string,
) {
  const base = createChatModel(provider, provider.model, automaticCompaction, sessionId);
  const style = provider.thinking === false ? "none" : provider.thinkingStyle;
  const quietOptions = chatProviderOptions(provider.kind, quietThinkingBody(style));
  return quietOptions
    ? wrapLanguageModel({
        model: base,
        middleware: defaultSettingsMiddleware({ settings: { providerOptions: quietOptions } }),
      })
    : base;
}

export function recordTurnLimit(
  plan: TurnRoutePlan,
  failedTarget: ProjectorAnswerTarget,
  failure: AgentFailure,
): void {
  if (!plan.routerId) return;
  const key = candidateCooldownKey("projector", {
    provider: `${failedTarget.resolved.id}:${failedTarget.resolved.modelName}`,
  });
  markCandidateCooldown(key, {
    cooldownSeconds: plan.cooldownSeconds,
    resetAt: failure.resetAt,
  });
}
