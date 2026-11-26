import {
  CHATGPT_BASE_URL,
  CHATGPT_DEFAULT_MODEL,
} from "@ai-projector/core/modules/providers/index.ts";
import { chatgptAccessToken, hasChatgptCredential } from "./credentials.ts";
import { assertChatgptLocalUse } from "./access.ts";

const LIST_TIMEOUT_MS = 15_000;
/** The plan's default input window; gpt-6.1 and newer get the larger one, Astra stays small. */
const LEGACY_CONTEXT = 272_000;
const CURRENT_CONTEXT = 500_000;

const NON_CHAT =
  /embedding|moderation|whisper|transcri|(^|-)tts($|-)|realtime|audio|image|dall-e|sora|computer-use/i;

export const isChatgptModelId = (id: string): boolean => Boolean(id) && !NON_CHAT.test(id);

export async function listChatgptModels(providerId: string): Promise<string[] | undefined> {
  assertChatgptLocalUse();
  if (!(await hasChatgptCredential(providerId))) return;
  return fetchChatgptModels(await chatgptAccessToken(providerId));
}

/** Model ids the signed-in plan can use, as `GET /v1/models` describes them. */
export async function fetchChatgptModels(
  access: string,
  signal?: AbortSignal,
): Promise<string[] | undefined> {
  let response: Response;
  try {
    response = await fetch(`${CHATGPT_BASE_URL}/models`, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${access}`,
        "User-Agent": "Projector",
      },
      signal: AbortSignal.any([AbortSignal.timeout(LIST_TIMEOUT_MS), ...(signal ? [signal] : [])]),
      redirect: "error",
    });
  } catch {
    return;
  }
  if (!response.ok) return;
  const body = (await response.json().catch(() => undefined)) as
    | { data?: unknown[]; models?: unknown[] }
    | undefined;
  // The plan endpoint lists its models under `models[].slug`; other OpenAI-compatible servers use
  // `data[].id`. Accept both instead of showing an empty list.
  const rows = Array.isArray(body?.data)
    ? body.data
    : Array.isArray(body?.models)
      ? body.models
      : [];
  const ids = rows.flatMap((row) => {
    const item = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
    // The plan endpoint marks internal entries as `hide`; only the listable API models are usable.
    if (item.visibility !== undefined && item.visibility !== "list") return [];
    if (item.supported_in_api === false) return [];
    const id =
      typeof row === "string"
        ? row.trim()
        : typeof item.slug === "string"
          ? item.slug.trim()
          : typeof item.id === "string"
            ? item.id.trim()
            : typeof item.name === "string"
              ? item.name.trim()
              : "";
    if (!id || !isChatgptModelId(id)) return [];
    return [id];
  });
  return [...new Set(ids)].sort((left, right) => left.localeCompare(right));
}

export function chatgptFallbackModels(): string[] {
  // Base ids of the ChatGPT-plan models; `-fast` variants are modes, not separate list entries.
  return [
    CHATGPT_DEFAULT_MODEL,
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-6-astra",
    "gpt-6-luna",
    "gpt-6-sol",
    "gpt-6.1-sol",
    "gpt-6.1-terra",
    "gpt-6.2-astra",
    "gpt-6.2-sol",
  ];
}

export function chatgptModelContext(id: string): number {
  const match = id.match(/^gpt-(\d+)(?:\.(\d+))?/);
  if (!match) return CURRENT_CONTEXT;
  if (id.includes("-astra")) return LEGACY_CONTEXT;
  const major = Number(match[1]);
  const minor = Number(match[2] ?? 0);
  return major > 6 || (major === 6 && minor >= 1) ? CURRENT_CONTEXT : LEGACY_CONTEXT;
}
