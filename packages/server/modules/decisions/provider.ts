import { readAgentRole } from "../agent-roles/index.ts";
import { HttpError } from "../http/index.ts";
import {
  envFallbackFromProcess,
  loadStoredProviders,
  resolveOpenAIProvider,
} from "../providers/index.ts";
import { decisionAdapter } from "./registry.ts";
import type { DecideOptions, DecisionAdapter } from "./types.ts";

export interface ResolvedNativeDecisionTarget {
  mode: "native";
  adapter: DecisionAdapter;
  provider: Awaited<ReturnType<typeof resolveOpenAIProvider>>;
  model: string;
}

export interface ResolvedChatDecisionTarget {
  mode: "chat";
  selection: Record<string, string>;
}

export type ResolvedDecisionTarget = ResolvedNativeDecisionTarget | ResolvedChatDecisionTarget;

function parseProviderSpec(value?: string): { providerId?: string; model?: string } {
  const trimmed = value?.trim();
  if (!trimmed) return {};
  const idx = trimmed.indexOf(":");
  if (idx < 0) return { providerId: trimmed };
  const providerId = trimmed.slice(0, idx).trim() || undefined;
  const model = trimmed.slice(idx + 1).trim() || undefined;
  return { providerId, model };
}

async function mergeSelection(
  options: Pick<DecideOptions, "role" | "provider" | "model" | "selection">,
) {
  const role = options.role ? await readAgentRole(options.role) : undefined;
  const merged: Record<string, string> = {
    ...(role?.selection ?? {}),
    ...(options.selection ?? {}),
  };
  if (options.provider?.trim()) merged.provider = options.provider.trim();
  if (options.model?.trim()) merged.model = options.model.trim();
  return merged;
}

/**
 * Resolves either a native decision adapter (e.g. OpenRouter Decisions) or falls back to
 * the chat-bridge when `requireNative` is not set.
 */
export async function resolveDecisionTarget(
  options: Pick<DecideOptions, "role" | "provider" | "model" | "selection" | "requireNative">,
): Promise<ResolvedDecisionTarget> {
  const selection = await mergeSelection(options);
  const spec = parseProviderSpec(selection.provider);
  const requestedProviderId = spec.providerId;
  const requestedModel = options.model?.trim() || spec.model || selection.model?.trim() || "";

  const stored = await loadStoredProviders(envFallbackFromProcess());

  // 1) Explicit provider requested.
  if (requestedProviderId) {
    const found = stored.providers.find((p) => p.id === requestedProviderId);
    if (!found) {
      if (options.requireNative) {
        throw new HttpError(404, `Провайдер "${requestedProviderId}" не найден`);
      }
      return { mode: "chat", selection };
    }
    if (!found.enabled) {
      throw new HttpError(400, `Провайдер «${found.name}» выключен`);
    }
    const adapter = decisionAdapter(found.kind);
    if (adapter) {
      const resolved = await resolveOpenAIProvider({ providerId: found.id });
      if (!resolved.url.trim()) throw new HttpError(400, "У провайдера не задан адрес");
      if (adapter.requiresKey && !resolved.apiKey) {
        throw new HttpError(400, `У провайдера «${resolved.name}» нет ключа API`);
      }
      const model = requestedModel || adapter.defaultModel || resolved.model;
      if (!model) {
        throw new HttpError(400, `Для провайдера «${resolved.name}» не указана decision-модель`);
      }
      return { mode: "native", adapter, provider: resolved, model };
    }
    if (options.requireNative) {
      throw new HttpError(
        400,
        `Вид провайдера «${found.kind}» не поддерживает нативные decision-модели`,
      );
    }
    return { mode: "chat", selection };
  }

  // 2) Auto-discover an enabled provider with a registered decision adapter
  //    (active provider first, then any enabled provider with a valid key).
  const ordered = [
    ...stored.providers.filter((p) => p.id === stored.activeProviderId),
    ...stored.providers.filter((p) => p.id !== stored.activeProviderId),
  ].filter((p) => p.enabled);

  for (const candidate of ordered) {
    const adapter = decisionAdapter(candidate.kind);
    if (!adapter) continue;
    const resolved = await resolveOpenAIProvider({ providerId: candidate.id });
    if (!resolved.url.trim()) continue;
    if (adapter.requiresKey && !resolved.apiKey) continue;
    const model = requestedModel || adapter.defaultModel || resolved.model;
    if (!model) continue;
    return { mode: "native", adapter, provider: resolved, model };
  }

  if (options.requireNative) {
    throw new HttpError(
      400,
      "Нативная decision-модель не настроена (включите провайдер с поддержкой decisions, например OpenRouter)",
    );
  }
  return { mode: "chat", selection };
}
