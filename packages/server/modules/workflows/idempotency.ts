import { createHash } from "node:crypto";
import { hotState } from "../hot-state/index.ts";
import { HttpError } from "../http/index.ts";

interface IdempotencyEntry {
  payloadHash: string;
  createdAt: number;
  promise: Promise<unknown>;
}

const TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 500;

const registry = hotState(
  "projectorWorkflowIdempotency",
  () => new Map<string, IdempotencyEntry>(),
);

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

function hashPayload(payload: unknown): string {
  return createHash("sha256").update(stableStringify(payload)).digest("hex");
}

function pruneExpired(now: number): void {
  for (const [key, entry] of registry) {
    if (now - entry.createdAt > TTL_MS) registry.delete(key);
  }
  while (registry.size > MAX_ENTRIES) {
    const oldest = registry.keys().next().value;
    if (!oldest) break;
    registry.delete(oldest);
  }
}

export async function withWorkflowIdempotency<T>(
  scopeKey: string,
  requestId: string | undefined,
  payload: unknown,
  fn: () => Promise<T>,
): Promise<T> {
  const trimmed = typeof requestId === "string" ? requestId.trim() : "";
  if (!trimmed) return fn();
  const now = Date.now();
  pruneExpired(now);
  const key = `${scopeKey}:${trimmed}`;
  const payloadHash = hashPayload(payload);
  const existing = registry.get(key);
  if (existing) {
    if (existing.payloadHash !== payloadHash) {
      throw new HttpError(409, "Повторный запрос с тем же requestId и другими параметрами.");
    }
    return existing.promise as Promise<T>;
  }
  const promise = fn().catch((error) => {
    if (registry.get(key)?.promise === promise) registry.delete(key);
    throw error;
  });
  registry.set(key, { payloadHash, createdAt: now, promise });
  return promise;
}
