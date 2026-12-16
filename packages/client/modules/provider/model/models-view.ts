import type { ProviderModelCapability } from "./types.ts";

export const MODEL_PAGE_SIZE = 60;
export const MODEL_QUICK_CAPABILITIES: ProviderModelCapability[] = [
  "reasoning",
  "tools",
  "vision",
  "json",
];

export type ProviderModelsScope = "registered" | "catalog" | "all";
