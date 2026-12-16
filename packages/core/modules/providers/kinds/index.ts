/** Built-in provider kinds offered by Projector; plugin kinds use the same alphabet. */
export const BUILTIN_PROVIDER_KINDS = [
  "deepseek",
  "openrouter",
  "opencode-go",
  "qwencloud",
  "chatgpt",
  "local",
  "custom",
] as const;

export type BuiltinProviderKind = (typeof BUILTIN_PROVIDER_KINDS)[number];

/** The generic OpenAI-compatible kind used when no adapter recognizes a provider. */
export const DEFAULT_PROVIDER_KIND: BuiltinProviderKind = "custom";

/**
 * Kind of a provider. Besides the built-in presets a trusted plugin may add its own kind and the
 * balance reader that goes with it; the string form keeps old configs readable and forward-compatible.
 */
export type ProviderKind = BuiltinProviderKind | (string & {});

const PROVIDER_KIND_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/;

/** A kind that can safely live in providers.json; plugin kinds use the same alphabet. */
export function isProviderKind(value: unknown): value is ProviderKind {
  return typeof value === "string" && PROVIDER_KIND_PATTERN.test(value);
}

export function isBuiltinProviderKind(value: unknown): value is BuiltinProviderKind {
  return typeof value === "string" && (BUILTIN_PROVIDER_KINDS as readonly string[]).includes(value);
}
