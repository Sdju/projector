import { assertAllowedKeys, assertRecord, assertText } from "./agent.ts";

/**
 * A provider kind whose money balance a trusted plugin knows how to read. The kind becomes
 * selectable in the provider settings and its `read()` implementation is registered through
 * `api.providers.registerBalance`.
 */
export interface PluginBalanceContribution {
  /** Provider kind id; built-in kinds are reserved. */
  kind: string;
  /** Label of the kind in the provider settings. */
  title: string;
  description?: string;
  /** URL and model offered when the user adds a provider of this kind. */
  url?: string;
  model?: string;
}

/**
 * A provider kind whose usage/quotas a trusted plugin knows how to read via
 * `api.providers.registerUsageResolver`.
 */
export type PluginUsageContribution = PluginBalanceContribution;

const providerKindPattern = /^[a-z][a-z0-9._-]{0,63}$/;
const builtinProviderKinds = new Set([
  "custom",
  "local",
  "deepseek",
  "openrouter",
  "opencode-go",
  "qwencloud",
  "chatgpt",
]);

function validateProviderKindContribution(
  value: unknown,
  seen: Set<string>,
  label: string,
): PluginBalanceContribution {
  assertRecord(value, label);
  assertAllowedKeys(value, ["kind", "title", "description", "url", "model"], label);
  if (typeof value.kind !== "string" || !providerKindPattern.test(value.kind))
    throw new Error(`Некорректный вид: ${label}`);
  if (builtinProviderKinds.has(value.kind))
    throw new Error(`Вид зарезервирован Projector: ${value.kind}`);
  if (seen.has(value.kind)) throw new Error(`Повторяющийся вид: ${value.kind}`);
  seen.add(value.kind);
  assertText(value.title, `Название вида (${label})`, 120);
  if (value.description !== undefined)
    assertText(value.description, `Описание вида (${label})`, 1000);
  if (value.url !== undefined) assertText(value.url, `URL вида (${label})`, 500);
  if (value.model !== undefined) assertText(value.model, `Модель вида (${label})`, 200);
  return value as unknown as PluginBalanceContribution;
}

/** A provider kind a plugin brings its own balance reader for; built-ins stay Projector's. */
export function validateBalanceContribution(
  value: unknown,
  seen: Set<string>,
): PluginBalanceContribution {
  return validateProviderKindContribution(value, seen, "Провайдер баланса плагина");
}

/** A provider kind a plugin brings its own usage/quota reader for; built-ins stay Projector's. */
export function validateUsageContribution(
  value: unknown,
  seen: Set<string>,
): PluginUsageContribution {
  return validateProviderKindContribution(value, seen, "Провайдер расхода плагина");
}

/** Validates a `contributes.balances` array (type, count <= 20, unique non-reserved kinds). */
export function validateBalanceContributions(value: unknown): PluginBalanceContribution[] {
  if (!Array.isArray(value)) throw new Error("projector.contributes.balances должен быть массивом");
  if (value.length > 20) throw new Error("projector.contributes.balances: не более 20 видов");
  const kinds = new Set<string>();
  return value.map((item) => validateBalanceContribution(item, kinds));
}

/** Validates a `contributes.usage` array (type, count <= 20, unique non-reserved kinds). */
export function validateUsageContributions(value: unknown): PluginUsageContribution[] {
  if (!Array.isArray(value)) throw new Error("projector.contributes.usage должен быть массивом");
  if (value.length > 20) throw new Error("projector.contributes.usage: не более 20 видов");
  const kinds = new Set<string>();
  return value.map((item) => validateUsageContribution(item, kinds));
}
