import { deviceUrl } from "./device-url.ts";
import { discardResponseBody } from "./response-body.ts";

export interface RequestJsonOptions extends Omit<RequestInit, "body"> {
  /** JSON payload serialized once with `JSON.stringify` and `Content-Type: application/json`. */
  json?: unknown;
  /** Pre-serialized or raw request body passed to `fetch` as-is (never JSON-encoded again). */
  body?: BodyInit | null;
  /** Fallback error message when the server responds with a non-OK status without an `error` string. */
  fallbackError?: string;
}

export interface RequestJsonError extends Error {
  status: number;
}

function createRequestJsonError(message: string, status: number): RequestJsonError {
  const error = new Error(message) as RequestJsonError;
  error.status = status;
  return error;
}

function extractErrorMessage(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const error = (value as { error?: unknown }).error;
  return typeof error === "string" && error.trim() ? error : undefined;
}

async function readResponseJson(
  response: Response,
): Promise<{ ok: true; value: unknown } | { ok: false; value: undefined }> {
  if (typeof response.text === "function") {
    const text = await response.text();
    if (!text.trim()) return { ok: false, value: undefined };
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch {
      return { ok: false, value: undefined };
    }
  }
  try {
    return { ok: true, value: await response.json() };
  } catch {
    return { ok: false, value: undefined };
  }
}

export async function requestJson<T>(
  url: string | URL,
  options: RequestJsonOptions = {},
): Promise<T> {
  const { json, body, fallbackError, headers, cache = "no-store", ...init } = options;

  if (json !== undefined && body !== undefined) {
    throw new TypeError("requestJson: pass either 'json' or 'body', not both");
  }

  const hasJson = json !== undefined;
  const requestBody: BodyInit | null | undefined = hasJson ? JSON.stringify(json) : body;

  let requestHeaders: Headers | undefined;
  if (headers !== undefined || hasJson || typeof requestBody === "string") {
    requestHeaders = new Headers(headers);
    if ((hasJson || typeof requestBody === "string") && !requestHeaders.has("Content-Type")) {
      requestHeaders.set("Content-Type", "application/json");
    }
  }

  const response = await fetch(deviceUrl(url), {
    cache,
    ...init,
    ...(requestHeaders ? { headers: requestHeaders } : {}),
    ...(requestBody !== undefined ? { body: requestBody } : {}),
  });

  if (response.ok && response.status === 204) {
    await discardResponseBody(response);
    return undefined as T;
  }

  const parsed = await readResponseJson(response);

  if (!response.ok) {
    const serverMessage = extractErrorMessage(parsed.value);
    throw createRequestJsonError(
      serverMessage || fallbackError || `HTTP ${response.status}`,
      response.status,
    );
  }

  if (!parsed.ok) {
    throw createRequestJsonError(
      fallbackError || "Некорректный JSON-ответ сервера",
      response.status,
    );
  }

  return parsed.value as T;
}
