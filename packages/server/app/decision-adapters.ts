import { decisionAdapter, registerDecisionAdapter } from "../modules/decisions/index.ts";
import { openRouterDecisionAdapter } from "../modules/decision-adapters/openrouter/index.ts";

/** Built-in decision adapters: the generic decisions service knows no concrete provider kind. */
export function registerBuiltinDecisionAdapters(): void {
  for (const adapter of [openRouterDecisionAdapter]) {
    if (!decisionAdapter(adapter.kind)) registerDecisionAdapter(adapter);
  }
}

registerBuiltinDecisionAdapters();
