import {
  OPENCODE_GO_BASE_URL,
  OPENCODE_GO_DEFAULT_MODEL,
  OPENCODE_GO_PROVIDER_KIND,
  OPENCODE_GO_PROVIDER_NAME,
} from "@ai-projector/core/modules/providers/opencode-go/index.ts";
import type { ProviderKindExtra, ProviderPreset } from "../../provider/index.ts";
import OpenCodeGoDetails from "./ui/OpenCodeGoDetails.vue";

export { OpenCodeGoDetails };

export const opencodeGoPreset: ProviderPreset = {
  thinking: "openai",
  label: "OpenCode Go",
  name: OPENCODE_GO_PROVIDER_NAME,
  url: OPENCODE_GO_BASE_URL,
  model: OPENCODE_GO_DEFAULT_MODEL,
  keyPlaceholder: "ключ из консоли OpenCode",
  hint: "Чат по подписке Go без CLI OpenCode. Ключ хранится в системном хранилище секретов Projector. В карточке видны окна 5 часов, неделя и месяц — это не денежный баланс.",
  urlEditable: false,
  icon: "simple-icons:opencode",
  quickLabel: "OpenCode Go",
  quickOrder: 3,
};

export const opencodeGoProviderExtra: ProviderKindExtra = {
  kind: OPENCODE_GO_PROVIDER_KIND,
  component: OpenCodeGoDetails,
};
