import type { ProviderPreset, ProviderQuickOption } from "../../provider/index.ts";

export const customPreset: ProviderPreset = {
  thinking: "none",
  label: "Другой OpenAI-compatible",
  name: "Провайдер",
  url: "",
  model: "",
  keyPlaceholder: "API key",
  hint: "Для этого провайдера баланс недоступен.",
  icon: "cloud",
  numberedName: "Провайдер",
  buttonLabel: "Другой API",
  quickLabel: "Другой OpenAI API",
  quickOrder: 7,
};

/** Preset quick-add for OpenAI's public API: a custom provider with a known endpoint and model. */
export const openaiApiQuickOption: ProviderQuickOption = {
  id: "openai",
  label: "OpenAI API",
  kind: "custom",
  order: 0,
  match: (provider) => provider.url.includes("api.openai.com"),
  patch: {
    name: "OpenAI",
    url: "https://api.openai.com/v1",
    thinkingStyle: "openai",
    models: [{ id: "gpt-4.1", alias: "gpt-4.1" }],
  },
};
