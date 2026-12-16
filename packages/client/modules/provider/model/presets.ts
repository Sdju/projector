import type { ProviderKind } from "@ai-projector/core/modules/providers/kinds/index.ts";
import {
  BUILTIN_PROVIDER_KINDS,
  DEFAULT_PROVIDER_KIND,
} from "@ai-projector/core/modules/providers/kinds/index.ts";
import type { OpenAIProviderPublic, ProviderKindInfo, ThinkingStyle } from "./types.ts";

export { BUILTIN_PROVIDER_KINDS, DEFAULT_PROVIDER_KIND };

export interface ProviderPreset {
  label: string;
  name: string;
  /** Prefix for a numbered default name when several providers share the kind. */
  numberedName?: string;
  /** Short label of the "add provider" button; defaults to the first word of the title. */
  buttonLabel?: string;
  url: string;
  /** Shown before the address is chosen; never saved as a value. */
  urlPlaceholder?: string;
  /** Model registered with a new provider of this kind; the rest come from "load the list". */
  model: string;
  keyPlaceholder: string;
  /** The thinking dialect a new provider of this kind starts with. */
  thinking: ThinkingStyle;
  /** What Projector can show about the account besides chat. */
  hint: string;
  /** `oauth`: the provider signs in via its own flow and has no API-key field. */
  auth?: "key" | "oauth";
  /** `false`: the provider works without an API key (e.g. a local server). */
  requiresKey?: boolean;
  /** `false`: the address is fixed by the kind and is not edited in the card. */
  urlEditable?: boolean;
  /** Iconify name for the provider navigation and cards. */
  icon?: string;
  /** Label of the quick-add button in onboarding; absent when the kind is not offered there. */
  quickLabel?: string;
  /** Position of the quick-add option; lower comes first. */
  quickOrder?: number;
  /** Extra provider fields applied when the kind is added from onboarding. */
  quickPatch?: Partial<OpenAIProviderPublic>;
}

/** One quick-add button in onboarding, possibly an extra variant of a kind. */
export interface ProviderQuickOption {
  id: string;
  label: string;
  kind: ProviderKind;
  order: number;
  patch?: Partial<OpenAIProviderPublic>;
  /** Matches an existing provider row that should be edited instead of adding another. */
  match?: (provider: OpenAIProviderPublic) => boolean;
}

const presets = new Map<string, ProviderPreset>();
const quickOptions = new Map<string, ProviderQuickOption>();

/** Registers or replaces an extra quick-add option not tied to a preset's own label. */
export function registerProviderQuickOption(option: ProviderQuickOption): void {
  quickOptions.set(option.id, option);
}

/** Quick-add buttons for onboarding in declared order. */
export function providerQuickOptions(): ProviderQuickOption[] {
  return [...quickOptions.values()].sort((left, right) => left.order - right.order);
}

/** Пресет вида: пришедший из модуля провайдера при композиции. */
export function registerProviderPreset(kind: string, preset: ProviderPreset): void {
  presets.set(kind, preset);
  if (preset.quickLabel) {
    quickOptions.set(kind, {
      id: kind,
      label: preset.quickLabel,
      kind,
      order: preset.quickOrder ?? 100,
      ...(preset.quickPatch ? { patch: preset.quickPatch } : {}),
    });
  } else {
    quickOptions.delete(kind);
  }
}

/** A plugin kind gets a plain OpenAI-compatible preset with the URL the plugin named. */
export function providerPreset(kind: ProviderKind, info?: ProviderKindInfo): ProviderPreset {
  const preset = presets.get(kind);
  if (preset) return preset;
  return {
    label: info?.title ?? kind,
    name: info?.title ?? kind,
    url: info?.url ?? "",
    model: info?.model ?? "",
    keyPlaceholder: "API key",
    thinking: "none",
    hint: info?.description ?? "Вид провайдера и его баланс предоставил плагин.",
  };
}

/** Names of the thinking dialects in the provider settings. */
export const THINKING_STYLES: Array<{ value: ThinkingStyle; label: string }> = [
  { value: "none", label: "Не передавать" },
  { value: "qwen", label: "Qwen (enable_thinking)" },
  { value: "vllm", label: "vLLM, llama.cpp (chat_template_kwargs)" },
  { value: "deepseek", label: "DeepSeek (thinking + reasoning_effort)" },
  { value: "ollama", label: "Ollama, LM Studio (reasoning_effort, можно выключить)" },
  { value: "openai", label: "OpenAI (reasoning_effort)" },
  { value: "openrouter", label: "OpenRouter (reasoning)" },
];
