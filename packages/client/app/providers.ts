import {
  registerProviderKindExtra,
  registerProviderPreset,
  registerProviderQuickOption,
} from "../modules/provider/index.ts";
import { chatgptPreset, chatgptProviderExtra } from "../modules/provider-kinds/chatgpt/index.ts";
import { customPreset, openaiApiQuickOption } from "../modules/provider-kinds/custom/index.ts";
import { deepseekPreset } from "../modules/provider-kinds/deepseek/index.ts";
import { localPreset } from "../modules/provider-kinds/local/index.ts";
import {
  opencodeGoPreset,
  opencodeGoProviderExtra,
} from "../modules/provider-kinds/opencode-go/index.ts";
import {
  openrouterPreset,
  openrouterProviderExtra,
} from "../modules/provider-kinds/openrouter/index.ts";
import {
  qwenCloudPreset,
  qwenCloudProviderExtra,
} from "../modules/provider-kinds/qwencloud/index.ts";

/**
 * Виды провайдеров со своим пресетом и частью карточки. Общая панель перечисляет всех одинаково,
 * а данные и подробности вида приходят из его модуля.
 */
export function registerBuiltinProviderExtras(): void {
  registerProviderPreset("deepseek", deepseekPreset);
  registerProviderPreset("openrouter", openrouterPreset);
  registerProviderKindExtra(openrouterProviderExtra);
  registerProviderPreset("opencode-go", opencodeGoPreset);
  registerProviderKindExtra(opencodeGoProviderExtra);
  registerProviderPreset("qwencloud", qwenCloudPreset);
  registerProviderKindExtra(qwenCloudProviderExtra);
  registerProviderPreset("chatgpt", chatgptPreset);
  registerProviderKindExtra(chatgptProviderExtra);
  registerProviderPreset("local", localPreset);
  registerProviderPreset("custom", customPreset);
  registerProviderQuickOption(openaiApiQuickOption);
}
