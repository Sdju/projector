import type {
  ProviderModelCapability,
  ProviderModelKind,
  ProviderModelModality,
  ProviderModelPrice,
} from "@ai-projector/core/modules/providers/catalog/index.ts";

export const CHECKED_AT = "2026-11-23";

export interface LocalEntry {
  kind?: ProviderModelKind;
  contextTokens?: number;
  maxOutputTokens?: number;
  price?: ProviderModelPrice;
  priceNote?: string;
  currency?: string;
  capabilities?: ProviderModelCapability[];
  input?: ProviderModelModality[];
  output?: ProviderModelModality[];
  source?: string;
  deprecated?: boolean;
}

/**
 * Media and other non-chat models that show up in provider `/models` lists. They cannot be
 * registered as chat models, but they must not look like chat either: the list says what goes in
 * and what comes out, and the tariff is per image, second, minute or 10k characters.
 */
const ALIBABA_SOURCE = "https://www.alibabacloud.com/help/en/model-studio/model-pricing";
const OPENAI_SOURCE = "https://platform.openai.com/docs/pricing";

function imageModel(
  rate: string,
  source = OPENAI_SOURCE,
  input: ProviderModelModality[] = ["text"],
): LocalEntry {
  return {
    kind: "image",
    input,
    output: ["image"],
    priceNote: rate,
    source,
    capabilities: input.includes("image") ? ["vision"] : undefined,
  };
}

function speechModel(rate: string, source: string): LocalEntry {
  return { kind: "speech", input: ["text"], output: ["audio"], priceNote: rate, source };
}

function transcriptionModel(rate: string, source = OPENAI_SOURCE): LocalEntry {
  return { kind: "transcription", input: ["audio"], output: ["text"], priceNote: rate, source };
}

const MEDIA: Record<string, LocalEntry> = {
  "qwen-image-3.0-pro": imageModel("1K — $0,04, 2K — $0,0688 за изображение", ALIBABA_SOURCE),
  "qwen-image-3.0": imageModel("$0,03 за изображение (1K)", ALIBABA_SOURCE),
  "qwen-image-2.1-pro": imageModel("$0,04 за изображение", ALIBABA_SOURCE),
  "qwen-image-2.1-turbo": imageModel("$0,016 за изображение", ALIBABA_SOURCE),
  "qwen-image-2.0": imageModel("$0,035 за изображение", ALIBABA_SOURCE),
  "qwen-image-2.0-pro": imageModel("$0,075 за изображение", ALIBABA_SOURCE),
  "wan3.0-video": {
    kind: "video",
    input: ["text"],
    output: ["video"],
    priceNote: "480P — $0,05, 720P — $0,1, 1080P — $0,2 за секунду",
    source: ALIBABA_SOURCE,
  },
  "wan2.6-t2v": {
    kind: "video",
    input: ["text"],
    output: ["video"],
    priceNote: "720P — $0,1, 1080P — $0,15 за секунду",
    source: ALIBABA_SOURCE,
  },
  "wan2.6-i2v": {
    kind: "video",
    input: ["text", "image"],
    output: ["video"],
    priceNote: "720P — $0,1, 1080P — $0,15 за секунду",
    source: ALIBABA_SOURCE,
    capabilities: ["vision"],
  },
  "qwen3-tts-flash": speechModel("$0,11 за 10 тыс. символов", ALIBABA_SOURCE),
  "qwen-audio-3.1-asr-flash": transcriptionModel(
    "вход $0,15, выход $0,47 за 1 млн токенов",
    ALIBABA_SOURCE,
  ),
  "qwen-audio-3.1-realtime-plus": {
    kind: "speech",
    input: ["text", "audio"],
    output: ["text", "audio"],
    priceNote: "текст $0,8 / $6,4, звук $6,4 / $24 за 1 млн токенов",
    source: ALIBABA_SOURCE,
    capabilities: ["audio-input"],
  },
  "qwen-audio-3.1-realtime-flash": {
    kind: "speech",
    input: ["text", "audio"],
    output: ["text", "audio"],
    priceNote: "текст $0,23 / $0,7, звук $0,93 / $1,87 за 1 млн токенов",
    source: ALIBABA_SOURCE,
    capabilities: ["audio-input"],
  },
  "whisper-1": transcriptionModel("$0,006 за минуту"),
  "gpt-4o-mini-transcribe": transcriptionModel("$0,003 за минуту (оценка провайдера)"),
  "gpt-4o-transcribe": transcriptionModel("$0,006 за минуту"),
  "gpt-transcribe": transcriptionModel("$0,0045 за минуту"),
  "tts-1": speechModel("$15 за 1 млн символов", OPENAI_SOURCE),
  "gpt-4o-mini-tts": speechModel("$12 за 1 млн аудиотокенов на выходе", OPENAI_SOURCE),
  "gpt-image-1": imageModel("цена не опубликована на странице тарифа", OPENAI_SOURCE, [
    "text",
    "image",
  ]),
  "dall-e-3": imageModel("цена не опубликована на странице тарифа"),
};

/** Media models that the provider lists by family with dates or size suffixes. */
export function mediaEntry(id: string): LocalEntry | undefined {
  const base = baseId(id.toLowerCase());
  const exact = MEDIA[base];
  if (exact) return exact;
  if (/^wan\d+(\.\d+)?-(t2v|i2v|video)/.test(base) || base.includes("-video"))
    return {
      kind: "video",
      input: base.includes("i2v") || base.includes("image") ? ["text", "image"] : ["text"],
      output: ["video"],
      priceNote: "цена за секунду по разрешению — на странице тарифа провайдера",
      source: ALIBABA_SOURCE,
    };
  if (base.includes("asr") || base.includes("transcri"))
    return transcriptionModel("цена за минуту или токены — на странице тарифа", ALIBABA_SOURCE);
  if (base.includes("tts") || base.includes("cosyvoice"))
    return speechModel("цена за 10 тыс. символов — на странице тарифа", ALIBABA_SOURCE);
  if (base.includes("image") || base.includes("dall-e"))
    return imageModel("цена за изображение — на странице тарифа провайдера");
  if (base.includes("embedding")) return { kind: "embedding", input: ["text"], output: ["vector"] };
  if (base.includes("rerank")) return { kind: "rerank", input: ["text"], output: ["vector"] };
  return undefined;
}

/** The model id without its dated snapshot: `qwen3.7-plus-2026-05-26` → `qwen3.7-plus`. */
export function baseId(id: string): string {
  return id.replace(/-\d{4}-\d{2}-\d{2}$/, "").replace(/-latest$/, "");
}
