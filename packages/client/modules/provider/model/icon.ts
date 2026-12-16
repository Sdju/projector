import type { OpenAIProviderPublic } from "./types.ts";

const KIND_ICONS: Record<string, string> = {
  deepseek: "simple-icons:deepseek",
  openrouter: "simple-icons:openrouter",
  qwencloud: "simple-icons:qwen",
  chatgpt: "simple-icons:openai",
  "opencode-go": "simple-icons:opencode",
};

const MATCHERS: ReadonlyArray<[RegExp, string]> = [
  [/deepseek/i, "simple-icons:deepseek"],
  [/openrouter/i, "simple-icons:openrouter"],
  [/qwen|dashscope/i, "simple-icons:qwen"],
  [/openai|chatgpt/i, "simple-icons:openai"],
  [/opencode/i, "simple-icons:opencode"],
  [/anthropic|claude/i, "simple-icons:anthropic"],
  [/gemini|generativelanguage\.googleapis/i, "simple-icons:googlegemini"],
  [/ollama|11434/i, "simple-icons:ollama"],
  [/mistral/i, "simple-icons:mistralai"],
  [/perplexity/i, "simple-icons:perplexity"],
  [/moonshot|kimi/i, "simple-icons:kimi"],
  [/huggingface/i, "simple-icons:huggingface"],
];

/** Иконка провайдера для навигации и списков: по виду, адресу или названию. */
export function providerIcon(
  provider: Pick<OpenAIProviderPublic, "id" | "kind" | "name" | "url" | "thinkingStyle">,
): string {
  const byKind = KIND_ICONS[provider.kind];
  if (byKind) return byKind;
  if (provider.id === "env") return "key-round";
  const haystack = `${provider.url} ${provider.name}`;
  for (const [pattern, icon] of MATCHERS) {
    if (pattern.test(haystack)) return icon;
  }
  if (provider.kind === "local") {
    return provider.thinkingStyle === "ollama" ? "simple-icons:ollama" : "server";
  }
  return "cloud";
}
