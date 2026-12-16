import {
  decisionAdapter,
  registerDecisionAdapter,
  type DecisionAdapter,
} from "../modules/decisions/index.ts";
import { openRouterDecisionAdapter } from "../modules/decision-adapters/openrouter/index.ts";
import { hotState } from "../modules/hot-state/index.ts";

const builtinAdapters = hotState(
  "projectorBuiltinDecisionAdapters",
  () => new WeakSet<DecisionAdapter>(),
);

/** Built-in decision adapters: the generic decisions service knows no concrete provider kind. */
export function registerBuiltinDecisionAdapters(): void {
  for (const adapter of [openRouterDecisionAdapter]) {
    const existing = decisionAdapter(adapter.kind);
    if (existing && !builtinAdapters.has(existing)) continue;
    registerDecisionAdapter(adapter);
    builtinAdapters.add(adapter);
  }
}

registerBuiltinDecisionAdapters();
