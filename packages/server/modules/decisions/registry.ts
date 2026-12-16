import type { DecisionAdapter } from "./types.ts";
import { hotState } from "../hot-state/index.ts";

const adapters = hotState("projectorDecisionAdapters", () => new Map<string, DecisionAdapter>());

/** Registers a decision adapter for a provider kind; re-registering on HMR replaces the previous entry. */
export function registerDecisionAdapter(adapter: DecisionAdapter): () => void {
  adapters.set(adapter.kind, adapter);
  return () => {
    if (adapters.get(adapter.kind) === adapter) adapters.delete(adapter.kind);
  };
}

export function decisionAdapter(kind: string | undefined): DecisionAdapter | undefined {
  return kind ? adapters.get(kind) : undefined;
}

export function decisionAdapters(): DecisionAdapter[] {
  return [...adapters.values()];
}
