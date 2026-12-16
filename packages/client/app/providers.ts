import { registerProviderKindExtra, registerProviderPreset } from "../modules/provider/index.ts";
import { chatgptPreset, chatgptProviderExtra } from "../modules/provider-chatgpt/index.ts";
import {
  opencodeGoPreset,
  opencodeGoProviderExtra,
} from "../modules/provider-opencode-go/index.ts";
import { qwenCloudPreset, qwenCloudProviderExtra } from "../modules/provider-qwencloud/index.ts";

/**
 * Виды провайдеров со своим пресетом и частью карточки. Общая панель перечисляет всех одинаково,
 * а данные и подробности вида приходят из его модуля.
 */
export function registerBuiltinProviderExtras(): void {
  registerProviderPreset("opencode-go", opencodeGoPreset);
  registerProviderKindExtra(opencodeGoProviderExtra);
  registerProviderPreset("qwencloud", qwenCloudPreset);
  registerProviderKindExtra(qwenCloudProviderExtra);
  registerProviderPreset("chatgpt", chatgptPreset);
  registerProviderKindExtra(chatgptProviderExtra);
}
