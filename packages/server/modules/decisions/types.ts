import type {
  DecisionAnswerFor,
  DecisionCapabilities,
  DecisionImageInput,
  DecisionQuestions,
  DecisionRequest,
  DecisionState,
  DecisionUsage,
} from "@ai-projector/core/modules/decisions/index.ts";

export interface DecisionProviderContext {
  providerId: string;
  name: string;
  kind: string;
  url: string;
  apiKey: string;
  model: string;
  signal: AbortSignal;
}

export type DecisionCatalogContext = Omit<DecisionProviderContext, "model">;

export interface DecisionAdapterModel {
  id: string;
  title?: string;
  description?: string;
  capabilities: DecisionCapabilities;
}

export interface DecisionAdapterResult<Q extends DecisionQuestions = DecisionQuestions> {
  model: string;
  answers: { [K in keyof Q]: DecisionAnswerFor<Q[K]> };
  usage: DecisionUsage;
}

/**
 * Provider-kind adapter for native decision models (OpenRouter Decisions, System One, etc.).
 * Keeps the generic decisions service free of provider-specific wire logic.
 */
export interface DecisionAdapter {
  kind: string;
  requiresKey?: boolean;
  defaultModel?: string;
  capabilities(modelId: string): DecisionCapabilities;
  listModels?(
    ctx: DecisionCatalogContext,
  ): Promise<DecisionAdapterModel[]> | DecisionAdapterModel[];
  evaluate<Q extends DecisionQuestions>(
    ctx: DecisionProviderContext,
    request: DecisionRequest<Q>,
  ): Promise<DecisionAdapterResult<Q>>;
}

export interface DecideOptions<Q extends DecisionQuestions = DecisionQuestions> {
  /** Task label recorded in spend analytics (e.g. `workflow:review`, `judge`). */
  scope?: string;
  /** Optional role whose selection is consulted for provider/model routing. */
  role?: string;
  /** Provider ID or `providerId:model`. */
  provider?: string;
  /** Explicit decision model ID (e.g. `typesafe/jev-latest`, `cloudflare/clef`). */
  model?: string;
  /** Extra selection overrides merged under explicit `provider`/`model`. */
  selection?: Record<string, string>;
  state: DecisionState;
  images?: readonly DecisionImageInput[];
  questions: Q;
  /** Reject chat-model fallback when no native decision adapter is available. */
  requireNative?: boolean;
  /** Reuse cached per-question answers for identical inputs (default true). */
  cache?: boolean;
  /** Allow explicit user-triggered chat fallback even if provider disables background calls. */
  explicit?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}
