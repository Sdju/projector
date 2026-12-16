import { agentIsBuiltin } from "../agent/index.ts";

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
