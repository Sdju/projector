import type { ProviderPreset } from "../../provider/index.ts";

export const localPreset: ProviderPreset = {
  thinking: "ollama",
  label: "Локальный (Ollama, LM Studio…)",
  name: "Локальный",
  url: "http://localhost:11434/v1",
  model: "",
  keyPlaceholder: "обычно не нужен",
  hint: "Локальному провайдеру баланс не нужен, ключ обычно не требуется.",
  icon: "simple-icons:ollama",
  requiresKey: false,
  quickLabel: "Локальный (Ollama / LM Studio)",
  quickOrder: 6,
};
