import { providerPreset } from "./presets.ts";
import type { OpenAIProviderPublic } from "./types.ts";

/** Иконка провайдера для навигации и списков: по виду или по общему виду подключения. */
export function providerIcon(
  provider: Pick<OpenAIProviderPublic, "id" | "kind" | "name" | "url" | "thinkingStyle">,
): string {
  const preset = providerPreset(provider.kind);
  if (preset.icon) return preset.icon;
  if (provider.id === "env") return "key-round";
  if (preset.requiresKey === false) {
    return provider.thinkingStyle === "ollama" ? "simple-icons:ollama" : "server";
  }
  return "cloud";
}
