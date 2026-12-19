import { APICallError } from "ai";
import {
  failureFromStatus,
  failureFromText,
  failureResetFromText,
  isAgentFailure,
  sanitizeFailureText,
  failureRetryable,
  type AgentFailure,
  type AgentFailureAction,
  type AgentFailureClass,
} from "@ai-projector/core/modules/agent-failure/index.ts";
import { classifyProviderError } from "../providers/index.ts";

/** Network codes that mean the same thing as a dropped connection. */
const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "EPIPE",
  "ENOTFOUND",
]);

/** A failure assembled from parts already known to the caller. */
export function makeFailure(input: {
  message?: string | undefined;
  code?: string | null;
  class?: AgentFailureClass | undefined;
  status?: number | null;
  statusClass?: AgentFailureClass | undefined;
  retryable?: boolean | null;
  resetAt?: number | null;
  action?: AgentFailureAction | undefined;
}): AgentFailure {
  const raw = input.message?.trim() || "Ошибка агента";
  const message = sanitizeFailureText(raw) || "Ошибка агента";
  const fallbackClass =
    input.statusClass ?? failureFromStatus(input.status) ?? failureFromText(message);
  const failureClass = input.class ?? fallbackClass;
  const failure: AgentFailure = {
    class: failureClass,
    message,
    code: input.code ?? (input.status ? `http_${input.status}` : null),
    retryable:
      input.retryable ??
      (failureClass === "usage_limit" ||
      failureClass === "transport_error" ||
      failureClass === "provider_error"
        ? true
        : failureClass === "permission_error" || failureClass === "validation_error"
          ? false
          : null),
  };
  const resetAt = input.resetAt ?? undefined;
  if (failure.class === "usage_limit" && resetAt !== undefined && Number.isFinite(resetAt)) {
    failure.resetAt = resetAt;
  }
  if (input.action?.label && input.action.url.startsWith("https://")) {
    failure.action = input.action;
  }
  return failure;
}

/** A failure from any thrown value: AI SDK errors keep their status and retry advice. */
export function failureFromError(error: unknown, fallback = "Ошибка агента"): AgentFailure {
  const matched = classifyProviderError(error);
  if (matched)
    return makeFailure({
      class: matched.class,
      code: matched.code,
      retryable: matched.retryable,
      message: matched.message,
      action: matched.action,
    });
  if (APICallError.isInstance(error)) {
    const status = error.statusCode ?? null;
    return makeFailure({
      message: error.message || fallback,
      status,
      code: status === null ? "api_error" : `http_${status}`,
      retryable: error.isRetryable ?? null,
      resetAt: resetFromHeaders(error.responseHeaders),
    });
  }
  if (error instanceof Error) {
    const cause = error.cause as { code?: unknown } | undefined;
    const code = typeof cause?.code === "string" ? cause.code : null;
    const text = `${error.message}${code ? ` (${code})` : ""}`;
    const failure = makeFailure({
      message: error.message || fallback,
      code,
      retryable: code !== null && TRANSIENT_CODES.has(code) ? true : null,
    });
    // A network code is stronger evidence than the provider's wording.
    if (code !== null && TRANSIENT_CODES.has(code)) return { ...failure, class: "transport_error" };
    if (failure.class === "usage_limit" && failure.resetAt === undefined) {
      const resetAt = failureResetFromText(text);
      if (resetAt !== undefined) return { ...failure, resetAt };
    }
    return failure;
  }
  return makeFailure({ message: typeof error === "string" ? error : fallback });
}

/** A failure from an ACP stop reason or a JSON-RPC error of an ACP agent. */
export function failureFromAcp(error?: unknown, stopReason?: unknown): AgentFailure {
  if (
    stopReason === "max_tokens" ||
    stopReason === "max_turn_requests" ||
    stopReason === "refusal"
  ) {
    const message =
      stopReason === "max_tokens"
        ? "Достигнут лимит ответа агента"
        : stopReason === "max_turn_requests"
          ? "Достигнут лимит шагов агента"
          : "Агент отказался выполнять запрос";
    return makeFailure({
      message,
      code: `stop_${stopReason}`,
      class: "provider_error",
      retryable: false,
    });
  }
  if (stopReason !== undefined && stopReason !== "end_turn" && stopReason !== "cancelled") {
    return makeFailure({
      message:
        typeof stopReason === "string"
          ? `Агент завершился: ${stopReason}`
          : "Агент завершился с ошибкой",
      code: "stop_reason",
      class: "provider_error",
      retryable: false,
    });
  }
  if (error && typeof error === "object") {
    const row = error as { code?: unknown; message?: unknown; fatal?: unknown };
    const status = typeof row.code === "number" ? row.code : null;
    const message = typeof row.message === "string" ? row.message : undefined;
    const failure = makeFailure({
      message,
      status,
      class: status === 401 || status === 403 ? "permission_error" : undefined,
    });
    // A dead connection is worth reopening; a rejected request is not.
    if (row.fatal === true && failure.class === "unknown")
      return { ...failure, class: "transport_error", retryable: true };
    return failure;
  }
  return failureFromError(error);
}

/** A failure from a Claude Code SDK result message. */
export function failureFromClaudeResult(message: {
  subtype?: unknown;
  is_error?: unknown;
  api_error_status?: unknown;
  result?: unknown;
  errors?: unknown;
  terminal_reason?: unknown;
}): AgentFailure {
  const status = typeof message.api_error_status === "number" ? message.api_error_status : null;
  const errors = Array.isArray(message.errors)
    ? message.errors.filter((item): item is string => typeof item === "string")
    : [];
  const result = typeof message.result === "string" ? message.result : "";
  const text = (result || errors.join("\n")).trim();
  const subtype = typeof message.subtype === "string" ? message.subtype : null;
  const classFromSubtype: AgentFailureClass | undefined =
    subtype === "error_max_turns" ? "validation_error" : undefined;
  const failure = makeFailure({
    message:
      text ||
      (subtype === "error_max_turns"
        ? "Достигнут лимит шагов Claude Code"
        : "Claude Code завершился с ошибкой"),
    status,
    class: classFromSubtype,
    code: subtype ?? (status === null ? null : `api_error_${status}`),
    retryable: subtype === "error_max_turns" ? false : null,
    resetAt: status === 429 ? failureResetFromText(text) : undefined,
  });
  // 529 is Anthropic's overloaded status, not an HTTP client error.
  if (status === 529) return { ...failure, class: "provider_error", retryable: true };
  return failure;
}

/** The chat keeps the failure, but the old string stays for pages and saved turns. */
export function errorEventData(
  error: string,
  failure?: AgentFailure,
): { error: string; failure?: AgentFailure } {
  return failure ? { error, failure } : { error };
}

function resetFromHeaders(headers: Record<string, string> | undefined): number | undefined {
  const value = headers?.["retry-after"] ?? headers?.["Retry-After"];
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Date.now() + seconds * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? date : undefined;
}

/** The failure an error event carries; plain error text becomes a classified failure. */
export function failureFromEvent(data: unknown): AgentFailure {
  const body = (data ?? {}) as {
    failure?: unknown;
    error?: unknown;
    status?: unknown;
    code?: unknown;
  };
  if (isAgentFailure(body.failure)) return body.failure;
  return makeFailure({
    message: typeof body.error === "string" ? body.error : "Ошибка агента",
    status: typeof body.status === "number" ? body.status : null,
    code: typeof body.code === "string" ? body.code : null,
  });
}

/** How old a limits snapshot may be to supply a quota reset. */
export const QUOTA_RESET_MAX_AGE_MS = 15 * 60_000;

/** Reads an agent's limits; composition wires usage-watch here to avoid an agent ↔ usage cycle. */
export type AgentUsageLimitsReader = (backend: string) => Promise<unknown>;

let usageLimitsReader: AgentUsageLimitsReader | undefined;

/** Points quota failures at the shared limits watch; called by the server composition. */
export function configureAgentUsageLimits(reader: AgentUsageLimitsReader | undefined): void {
  usageLimitsReader = reader;
}

const recordOf = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * The reset time of the only exhausted window of a fresh limits snapshot, in ms since the epoch.
 * Snapshots store window resets in Unix seconds; unavailable, stale or ambiguous windows give no
 * reset instead of a guess.
 */
export function quotaResetFromUsage(value: unknown, now: number): number | undefined {
  const usage = recordOf(value);
  if (!usage || usage.status !== "ready") return;
  const windows = recordOf(usage.windows);
  if (!windows) return;
  const checkedAt = usage.checkedAt;
  if (typeof checkedAt !== "number" || !Number.isFinite(checkedAt) || checkedAt <= 0) return;
  const age = now - checkedAt;
  if (!Number.isFinite(age) || age < 0 || age > QUOTA_RESET_MAX_AGE_MS) return;
  const exhausted: Record<string, unknown>[] = [];
  for (const item of Object.values(windows)) {
    const window = recordOf(item);
    if (!window) continue;
    const used = typeof window.usedPercent === "number" ? window.usedPercent : 0;
    if (window.limited === true || used >= 100) exhausted.push(window);
  }
  if (exhausted.length !== 1) return;
  const resetsAt = exhausted[0]!.resetsAt;
  if (typeof resetsAt !== "number" || !Number.isFinite(resetsAt) || resetsAt <= 0) return;
  const resetAt = resetsAt * 1000;
  if (!Number.isSafeInteger(resetAt) || resetAt <= now || resetAt - now >= 31 * 86400000) return;
  return resetAt;
}

/**
 * Fills a `usage_limit` failure without a reset from the agent's limits provider. A reset already
 * present in the error (Retry-After, provider text or an ISO date) always wins.
 */
export async function supplementFailureQuotaReset(
  failure: AgentFailure,
  backend: string,
  now?: number,
): Promise<AgentFailure> {
  if (failure.class !== "usage_limit" || failure.resetAt !== undefined || !usageLimitsReader)
    return failure;
  let usage: unknown;
  try {
    usage = await usageLimitsReader(backend);
  } catch {
    return failure;
  }
  const resetAt = quotaResetFromUsage(usage, now ?? Date.now());
  return resetAt === undefined ? failure : { ...failure, resetAt };
}

/** Kept for callers that only have a failure and want the chat's retry policy. */
export { failureRetryable };
