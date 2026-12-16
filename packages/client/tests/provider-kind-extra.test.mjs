import { expect, test } from "vite-plus/test";
import { CHATGPT_BASE_URL } from "@ai-projector/core/modules/providers/chatgpt/index.ts";
import { OPENCODE_GO_BASE_URL } from "@ai-projector/core/modules/providers/opencode-go/index.ts";
import { providerPreset } from "../modules/provider/model/presets.ts";
import { providerKindExtra, registerProviderKindExtra } from "../modules/provider/index.ts";
import { registerBuiltinProviderExtras } from "../app/providers.ts";

test("provider kinds bring their own preset and details without the shared panel naming them", () => {
  expect(providerKindExtra("deepseek")).toBeUndefined();
  registerBuiltinProviderExtras();
  expect(providerPreset("qwencloud")).toMatchObject({
    label: "Qwen Cloud",
    url: "",
    model: "qwen3.8-flash",
  });
  expect(providerPreset("deepseek").label).toBe("DeepSeek");
  expect(providerPreset("opencode-go")).toMatchObject({
    label: "OpenCode Go",
    urlEditable: false,
    thinking: "openai",
    url: OPENCODE_GO_BASE_URL,
  });
  expect(providerKindExtra("opencode-go")?.kind).toBe("opencode-go");
  expect(providerPreset("chatgpt")).toMatchObject({
    label: "ChatGPT (подписка)",
    auth: "oauth",
    urlEditable: false,
    thinking: "openai",
    url: CHATGPT_BASE_URL,
  });
  expect(providerKindExtra("chatgpt")?.kind).toBe("chatgpt");
  const extra = providerKindExtra("qwencloud");
  expect(extra?.kind).toBe("qwencloud");
  expect(extra?.component).toBeTruthy();

  const replacement = { kind: "qwencloud", component: {} };
  registerProviderKindExtra(replacement);
  expect(providerKindExtra("qwencloud")).toBe(replacement);
});
