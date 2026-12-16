import {
  DEEPSEEK_BASE_URL,
  DEEPSEEK_DEFAULT_MODEL,
  DEEPSEEK_PROVIDER_NAME,
} from "@ai-projector/core/modules/providers/deepseek/index.ts";
import type { ProviderPreset } from "../../provider/index.ts";

export const deepseekPreset: ProviderPreset = {
  thinking: "deepseek",
  label: DEEPSEEK_PROVIDER_NAME,
  name: DEEPSEEK_PROVIDER_NAME,
  url: DEEPSEEK_BASE_URL,
  model: DEEPSEEK_DEFAULT_MODEL,
  keyPlaceholder: "sk-… с platform.deepseek.com",
  hint: "Баланс аккаунта показывается в статусной строке и обновляется раз в минуту.",
  icon: "simple-icons:deepseek",
  quickLabel: "DeepSeek",
  quickOrder: 1,
};
