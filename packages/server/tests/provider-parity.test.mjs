import { expect, test } from "vite-plus/test";
import {
  BUILTIN_PROVIDER_KINDS,
  DEFAULT_PROVIDER_KIND,
  isBuiltinProviderKind,
} from "@ai-projector/core/modules/providers/kinds/index.ts";
import { registerBuiltinProviders } from "../app/providers.ts";
import { registerBuiltinProviderExtras } from "../../client/app/providers.ts";
import {
  providerPreset,
  providerQuickOptions,
} from "../../client/modules/provider/model/presets.ts";
import { providerKindExtra } from "../../client/modules/provider/model/kind-extra.ts";
import { providerKindDriver, defaultThinkingStyle } from "../modules/providers/index.ts";

registerBuiltinProviders();
registerBuiltinProviderExtras();

test("every built-in provider kind has a server driver and a client preset", () => {
  for (const kind of BUILTIN_PROVIDER_KINDS) {
    expect(isBuiltinProviderKind(kind), kind).toBe(true);
    const driver = providerKindDriver(kind);
    expect(driver, `server driver ${kind}`).toBeDefined();
    expect(driver?.kind, kind).toBe(kind);

    const preset = providerPreset(kind);
    expect(preset.label, `preset ${kind}`).toBeTruthy();
    expect(preset.icon, `preset icon ${kind}`).toBeTruthy();
    expect(defaultThinkingStyle(kind), `thinking ${kind}`).toBe(preset.thinking);
    expect(
      providerQuickOptions().some((option) => option.kind === kind),
      `quick ${kind}`,
    ).toBe(true);
    if (kind === "chatgpt") expect(preset.auth).toBe("oauth");
    if (kind === "local") expect(preset.requiresKey).toBe(false);
    if (kind === "openrouter") expect(providerKindExtra(kind)?.kind).toBe(kind);
    if (kind === "opencode-go") expect(providerKindExtra(kind)?.kind).toBe(kind);
    if (kind === "qwencloud") expect(providerKindExtra(kind)?.kind).toBe(kind);
    if (kind === "chatgpt") expect(providerKindExtra(kind)?.kind).toBe(kind);
  }
  expect(DEFAULT_PROVIDER_KIND).toBe("custom");
});
