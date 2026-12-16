import type { ThinkingStyle } from "./thinking.ts";

/** Built-in presets of a provider. */
export type BuiltinProviderKind =
  | "custom"
  | "local"
  | "deepseek"
  | "openrouter"
  | "opencode-go"
  | "qwencloud"
  | "chatgpt";

/**
 * Kind of a provider. Besides the built-in presets a trusted plugin may add its own kind and the
 * balance reader that goes with it; the string form keeps old configs readable and forward-compatible.
 */
export type ProviderKind = BuiltinProviderKind | (string & {});

/** A model of a provider that Projector offers: `id` goes upstream, `alias` is the name clients see. */
/** What a million tokens of the model cost, in the currency of the provider's tariff. */
export interface ModelPrice {
  input: number;
  output: number;
  /** Prompt tokens served from the cache; unset means the price of `input`. */
  cacheRead?: number;
  /** Prompt tokens written to the cache; unset means the price of `input`. */
  cacheWrite?: number;
}

export interface ProviderModel {
  id: string;
  alias: string;
  price?: ModelPrice;
  /** Context window in tokens, when the user told it; the agent measures its context against it. */
  contextTokens?: number;
  /** `false` when the model has no thinking mode, so the request must not ask for it; unset means it can. */
  thinking?: boolean;
}

export interface OpenAIProviderPublic {
  id: string;
  name: string;
  kind: ProviderKind;
  /** The dialect in which the provider is asked to think. */
  thinkingStyle: ThinkingStyle;
  /** Registered name of the model that answers when the chosen one keeps failing. */
  fallbackModel?: string;
  url: string;
  /** A disabled provider offers none of its models to the agent or the gateway. */
  enabled: boolean;
  models: ProviderModel[];
  hasApiKey: boolean;
  /** Connected account label for OAuth-backed providers (e.g. email). */
  account?: string;
  /** Whether background/automatic requests are explicitly permitted for this provider. */
  backgroundAllowed?: boolean;
  /** OpenRouter can use a separate management key for its wallet. */
  hasBalanceApiKey?: boolean;
}

export interface OpenAIProviderWrite {
  id: string;
  name: string;
  kind?: ProviderKind;
  thinkingStyle?: ThinkingStyle;
  fallbackModel?: string;
  url: string;
  enabled?: boolean;
  models?: Array<{
    id: string;
    alias?: string;
    contextTokens?: number;
    thinking?: boolean;
    price?: ModelPrice;
  }>;
  /** Shorthand for a single model, for callers that only know one. */
  model?: string;
  apiKey?: string;
  balanceApiKey?: string;
}

/** A provider kind the settings may offer; plugin kinds come with their own balance reader. */
export interface ProviderKindInfo {
  kind: string;
  title: string;
  description?: string;
  /** URL and model pre-filled for a new provider of this kind. */
  url?: string;
  model?: string;
  /** Package that contributed the kind; absent for built-ins. */
  plugin?: string;
}

export interface OpenAIProvidersPublicState {
  activeProviderId: string | null;
  providers: OpenAIProviderPublic[];
  /** Provider kinds contributed by enabled, trusted plugins with a balance reader. */
  balanceKinds: ProviderKindInfo[];
  /** Provider kinds with a registered usage reader (spend, quotas, credits). */
  usageKinds: ProviderKindInfo[];
}

export interface OpenAIProvidersWriteState {
  activeProviderId: string | null;
  providers: OpenAIProviderWrite[];
}

export interface StoredOpenAIProvider {
  id: string;
  name: string;
  kind: ProviderKind;
  thinkingStyle: ThinkingStyle;
  fallbackModel?: string;
  url: string;
  enabled: boolean;
  models: ProviderModel[];
  /** Obfuscated key kept in the providers file; empty when the key lives in the keyring. */
  apiKey: string;
  /** On disk, `keyring` means the key is in the OS keyring under the provider's account. */
  vault?: "keyring";
  /** Optional second secret, used only by the balance reader. */
  balanceApiKey?: string;
  balanceVault?: "keyring";
}

export interface StoredProvidersConfig {
  activeProviderId: string | null;
  providers: StoredOpenAIProvider[];
}

export interface EnvOpenAIFallback {
  url?: string;
  apiKey?: string;
  model?: string;
  secret?: string;
}

export interface ResolvedOpenAIProvider {
  id: string;
  name: string;
  kind: ProviderKind;
  thinkingStyle: ThinkingStyle;
  /** Upstream id and thinking dialect of the fallback model, when one is set and registered. */
  fallback?: { model: string; modelName: string; thinking?: boolean; price?: ModelPrice };
  url: string;
  /** Upstream id of the chosen model: what goes into the request. */
  model: string;
  /** The registered name of the chosen model. */
  modelName: string;
  /** Context window of the chosen model in tokens, when registered. */
  contextTokens?: number;
  thinking?: boolean;
  price?: ModelPrice;
  apiKey: string;
  balanceApiKey?: string;
}

/** A tool call an earlier answer made; kept so the model still sees what it did and found. */
export interface AgentHistoryTool {
  id: string;
  name: string;
  /** The call's input as JSON text. */
  input?: string;
  output: string;
  failed?: boolean;
}

export interface AgentHistoryTurn {
  role: "user" | "assistant";
  content: string;
  /** The assistant's reasoning, read by Lens to name the intent behind its calls. */
  thoughts?: string;
  tools?: AgentHistoryTool[];
}

export interface ProviderBalanceEntry {
  currency: string;
  /** Decimal strings as the provider returns them; never rounded. */
  total: string;
  granted: string;
  toppedUp: string;
}

export interface ProviderBalance {
  /** `unsupported`: the provider has no balance to show (local, no public API). */
  status: "ready" | "unavailable" | "unsupported";
  entries: ProviderBalanceEntry[];
  /** The provider's own verdict whether calls still work; `null` when it does not say. */
  available: boolean | null;
  checkedAt: number;
  message: string | null;
  /** Id, name and kind of the provider the balance belongs to, when one was resolved. */
  providerId?: string;
  providerName?: string;
  providerKind?: string;
}
