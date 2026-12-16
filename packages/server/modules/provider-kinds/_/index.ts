import {
  createOpenAICompatibleClient,
  type ProjectorChatModel,
  type ResolvedOpenAIProvider,
} from "../../providers/index.ts";

export type Dict = Record<string, unknown>;

export const record = (value: unknown): Dict | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Dict) : null;

/** A decimal string exactly as an upstream sends it; never rewritten or rounded. */
export function decimalText(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const text = value.trim();
  return /^\d+(?:\.\d+)?$/.test(text) && Number.isFinite(Number(text)) ? text : null;
}

/** Some APIs send money as a JSON number: keep the decimal text, reject non-finite values. */
export function decimalNumberOrText(value: unknown): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? decimalText(String(value)) : null;
  return decimalText(value);
}

/** Exact decimal subtraction for money strings; `null` when the result would be negative. */
export function subtractDecimal(left: string, right: string): string | null {
  const [leftInteger, leftFraction = ""] = left.split(".");
  const [rightInteger, rightFraction = ""] = right.split(".");
  const scale = Math.max(leftFraction.length, rightFraction.length);
  const leftWhole = BigInt(`${leftInteger}${leftFraction.padEnd(scale, "0")}`);
  const rightWhole = BigInt(`${rightInteger}${rightFraction.padEnd(scale, "0")}`);
  const difference = leftWhole - rightWhole;
  if (difference < 0) return null;
  const text = difference.toString().padStart(scale + 1, "0");
  return scale ? `${text.slice(0, -scale)}.${text.slice(-scale)}` : text;
}

/** The model id without its dated snapshot: `qwen3.7-plus-2026-05-26` → `qwen3.7-plus`. */
export function baseId(id: string): string {
  return id.replace(/-\d{4}-\d{2}-\d{2}$/, "").replace(/-latest$/, "");
}

/** Standard OpenAI-compatible chat model for key-based provider kinds. */
export function standardChatModel(
  provider: ResolvedOpenAIProvider,
  modelId: string,
  headers?: Record<string, string>,
): ProjectorChatModel {
  return createOpenAICompatibleClient({
    openaiUrl: provider.url,
    openaiApiKey: provider.apiKey,
    kind: provider.kind,
    ...(headers ? { headers } : {}),
  }).chatModel(modelId);
}
