import type { ProviderKindExtra, ProviderPreset } from "../../provider/index.ts";
import {
  OPENROUTER_BASE_URL,
  OPENROUTER_DEFAULT_MODEL,
  OPENROUTER_PROVIDER_KIND,
  OPENROUTER_PROVIDER_NAME,
} from "@ai-projector/core/modules/providers/openrouter/index.ts";
import OpenRouterDetails from "./ui/OpenRouterDetails.vue";

export { OpenRouterDetails };

export const openrouterPreset: ProviderPreset = {
  thinking: "openrouter",
  label: "OpenRouter",
  name: OPENROUTER_PROVIDER_NAME,
  url: OPENROUTER_BASE_URL,
  model: OPENROUTER_DEFAULT_MODEL,
  keyPlaceholder: "sk-or-… с openrouter.ai/settings/keys",
  hint: "API key используется для моделей, отдельный management key — для остатка кредитов. Баланс обновляется раз в минуту.",
  icon: "simple-icons:openrouter",
  quickLabel: "OpenRouter",
  quickOrder: 2,
};

export const openrouterProviderExtra: ProviderKindExtra = {
  kind: OPENROUTER_PROVIDER_KIND,
  component: OpenRouterDetails,
};
