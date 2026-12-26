import type { WorkflowStepExecutorOverride } from "@ai-projector/core/modules/workflows/index.ts";
import { agentIsBuiltin } from "../agent/index.ts";

export function applyExecutorOverride<
  T extends {
    role?: string;
    backend?: string;
    router?: string;
    provider?: string;
    model?: string;
    thinking?: WorkflowStepExecutorOverride["thinking"];
  },
>(options: T, override: WorkflowStepExecutorOverride | undefined): T {
  if (!override) return options;
  const next = { ...options };
  if (override.role && override.role !== options.role) {
    next.role = override.role;
    if (!override.backend) delete next.backend;
    if (!override.router) delete next.router;
    if (!override.provider) delete next.provider;
    if (!override.model) delete next.model;
  }
  if (override.backend) next.backend = override.backend;
  if (override.router) next.router = override.router;
  if (override.provider) next.provider = override.provider;
  if (override.model) next.model = override.model;
  if (override.thinking) next.thinking = override.thinking;
  return next;
}

export function mergeWorkflowSelection(
  backend: string | undefined,
  roleSelection: Record<string, string> | undefined,
  overrides: {
    provider?: string;
    model?: string;
    thinking?: string;
    thinkingBudget?: number;
    selection?: Record<string, string>;
  },
): Record<string, string> | undefined {
  const merged: Record<string, string> = { ...roleSelection };
  if (overrides.provider) {
    merged.provider =
      overrides.model && !overrides.provider.includes(":")
        ? `${overrides.provider}:${overrides.model}`
        : overrides.provider;
  }
  if (overrides.model) {
    merged.model = overrides.model;
    if (merged.provider) {
      const [providerId] = merged.provider.split(":");
      if (providerId) merged.provider = `${providerId}:${overrides.model}`;
    }
  }
  if (overrides.thinking) {
    merged.thinking = overrides.thinking;
    if (backend && !agentIsBuiltin(backend) && !overrides.selection?.effort) {
      merged.effort = overrides.thinking;
    }
  }
  if (overrides.thinkingBudget !== undefined) {
    merged.thinkingBudget = String(overrides.thinkingBudget);
  }
  if (overrides.selection) {
    Object.assign(merged, overrides.selection);
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}
