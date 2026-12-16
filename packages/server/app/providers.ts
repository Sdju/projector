import { registerProviderKindDriver } from "../modules/providers/index.ts";
import { chatgptProviderDriver } from "../modules/provider-chatgpt/index.ts";
import { opencodeGoProviderDriver } from "../modules/provider-opencode-go/index.ts";

/**
 * Built-in provider kind drivers that extend the standard OpenAI-compatible path.
 * Composition is the only place that wires concrete kinds into the generic providers module.
 */
export function registerBuiltinProviderDrivers(): void {
  registerProviderKindDriver(chatgptProviderDriver);
  registerProviderKindDriver(opencodeGoProviderDriver);
}
