import type { generateText, LanguageModel, LanguageModelUsage } from "ai";
import type {
  AgentFailureAction,
  AgentFailureClass,
} from "@ai-projector/core/modules/agent-failure/index.ts";
import type {
  ProviderModelCapability,
  ProviderModelCatalog,
  ProviderModelKind,
  ProviderModelModality,
  ProviderModelPrice,
} from "@ai-projector/core/modules/providers/catalog/index.ts";
import type { ThinkingBody, ThinkingStyle } from "./thinking.ts";
import { hotState } from "../hot-state/index.ts";
import type {
  OpenAIProviderPublic,
  ProviderKind,
  ResolvedOpenAIProvider,
  StoredOpenAIProvider,
} from "./types.ts";

/** A concrete model, never the SDK's provider-id string form. */
export type ProjectorChatModel = Exclude<LanguageModel, string>;

/** Public connection metadata a driver attaches to a provider row. */
export interface ProviderPublicMeta {
  hasApiKey?: boolean;
  account?: string;
  backgroundAllowed?: boolean;
}

/** Provider-level hints attached to a chat model control option. */
export interface ProviderControlMeta {
  backgroundAllowed?: boolean;
  usageLink?: { label: string; url: string; title?: string };
}

/** A provider-specific failure classification returned by a driver. */
export interface ProviderFailureMatch {
  class: AgentFailureClass;
  code: string;
  retryable: boolean;
  message: string;
  action?: AgentFailureAction;
}

/** Static tariff/catalog facts a driver knows for one model id of its kind. */
export interface ProviderModelCatalogEntry {
  kind?: ProviderModelKind;
  contextTokens?: number;
  maxOutputTokens?: number;
  price?: ProviderModelPrice;
  priceNote?: string;
  currency?: string;
  capabilities?: ProviderModelCapability[];
  input?: ProviderModelModality[];
  output?: ProviderModelModality[];
  source?: string;
  deprecated?: boolean;
}

/**
 * Extension point for a provider kind that differs from standard API-key OpenAI-compatible servers.
 * Built-in drivers are registered at server composition, keeping shared modules free of kind-specific logic.
 */
export interface ProviderKindDriver {
  kind: string;
  /** `oauth`: credentials are managed by the driver instead of stored API keys. */
  auth?: "key" | "oauth";
  /** `false`: the provider works without an API key or OAuth connection (e.g. local server). */
  requiresKey?: boolean;
  /** Fixed base URL enforced whenever a provider of this kind is normalized or saved. */
  fixedUrl?: string;
  /** Default thinking dialect for this kind. */
  thinkingStyle?: ThinkingStyle;
  /** Recognizes an address of this kind when inferring a kind for legacy providers. */
  matchUrl?(url: string): boolean;
  /** Maps the saved provider URL to the OpenAI-compatible base used for requests. */
  resolveBaseUrl?(rawUrl: string): string;
  /** Hint appended to an upstream 401/403 error (e.g. region-bound keys). */
  authErrorHint?(status: number): string | undefined;
  /** Message shown when the kind has no balance reader. */
  unsupportedBalanceMessage?: string;
  /** Static catalog facts of one model id of this kind. */
  modelCatalogEntry?(id: string): ProviderModelCatalogEntry | undefined;
  /** Official page the kind's static tariff facts came from. */
  catalogSource?: string;
  /** The shared OpenRouter catalog supplies prices for this kind instead of a local tariff. */
  useOpenRouterPrices?: boolean;
  /** Extra upstream HTTP headers for chat models, model listing and the OpenAI gateway. */
  headers?: Record<string, string>;
  /** `false`: excluded from the OpenAI-compatible `/api/openai/v1` gateway. */
  gateway?: boolean;
  /** Message returned when the gateway rejects a model belonging to this kind. */
  gatewayError?: string;
  /** Public status fields (e.g. OAuth connection state, account, background permission). */
  publicMeta?(providerId: string): Promise<ProviderPublicMeta>;
  /** Extra metadata exposed on the chat's model selector option. */
  controlMeta?(provider: OpenAIProviderPublic): ProviderControlMeta | undefined;
  /** Cleans up driver-owned credentials when a provider is deleted or changes kind. */
  onRetire?(providerId: string): Promise<void>;
  /** Lists available model ids for a provider of this kind. */
  listModels?(saved?: StoredOpenAIProvider): Promise<string[]>;
  /** Adjusts model catalog details (such as plan-specific context windows). */
  decorateModelCatalog?(ids: string[], details: ProviderModelCatalog): void;
  /** Creates a concrete LanguageModel for chat, tasks, or service calls. */
  createModel(
    provider: ResolvedOpenAIProvider,
    modelId: string,
    options?: { background?: boolean; sessionId?: string },
  ): ProjectorChatModel;
  /** Maps a thinking body into AI SDK `providerOptions`. */
  providerOptions?(thinking: ThinkingBody): Record<string, ThinkingBody> | undefined;
  /** Checks whether an automatic/background request is permitted for this provider. */
  assertBackgroundAllowed?(providerId: string): Promise<void>;
  /** Identifies whether a LanguageModel instance was created by this driver. */
  ownsModel?(model: ProjectorChatModel): boolean;
  /** Custom non-streaming text generation (e.g. when upstream requires SSE). */
  generateText?(
    options: Parameters<typeof generateText>[0],
  ): Promise<{ text: string; usage: LanguageModelUsage }>;
  /** Classifies provider-specific errors (e.g. subscription plan limits). */
  classifyError?(error: unknown): ProviderFailureMatch | undefined;
}

const drivers = hotState(
  "projectorProviderKindDrivers",
  () => new Map<string, ProviderKindDriver>(),
);

/** Registers a driver for a provider kind; re-registering on HMR replaces the previous entry. */
export function registerProviderKindDriver(driver: ProviderKindDriver): () => void {
  drivers.set(driver.kind, driver);
  return () => {
    if (drivers.get(driver.kind) === driver) drivers.delete(driver.kind);
  };
}

export function providerKindDriver(kind: ProviderKind | undefined): ProviderKindDriver | undefined {
  return kind ? drivers.get(kind) : undefined;
}

/** All registered drivers in registration order, used for URL-based kind inference. */
export function providerKindDrivers(): ProviderKindDriver[] {
  return [...drivers.values()];
}

export function driverForModel(model: ProjectorChatModel): ProviderKindDriver | undefined {
  for (const driver of drivers.values()) {
    if (driver.ownsModel?.(model)) return driver;
  }
  return undefined;
}

export function classifyProviderError(error: unknown): ProviderFailureMatch | undefined {
  for (const driver of drivers.values()) {
    const match = driver.classifyError?.(error);
    if (match) return match;
  }
  return undefined;
}
