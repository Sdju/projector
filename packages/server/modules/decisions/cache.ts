import { createHash } from "node:crypto";
import type {
  DecisionAnswer,
  DecisionImageInput,
  DecisionQuestion,
  DecisionState,
} from "@ai-projector/core/modules/decisions/index.ts";

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 1000;

interface CacheEntry {
  at: number;
  answer: DecisionAnswer;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
}

export function hashDecisionState(
  state: DecisionState,
  images?: readonly DecisionImageInput[],
): string {
  const hash = createHash("sha256");
  hash.update(stableJson(state));
  if (images?.length) {
    hash.update("\0images:");
    for (const img of images) {
      hash.update(`${img.mime}:${img.detail ?? ""}:`);
      hash.update(img.data);
      hash.update("\0");
    }
  }
  return hash.digest("hex");
}

export function decisionCacheKey(
  providerId: string,
  model: string,
  stateHash: string,
  question: DecisionQuestion,
): string {
  return createHash("sha256")
    .update(stableJson([providerId, model, stateHash, question]))
    .digest("hex");
}

export class DecisionCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(options: { ttlMs?: number; maxEntries?: number } = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  }

  get(key: string): DecisionAnswer | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    // Refresh LRU order.
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.answer;
  }

  set(key: string, answer: DecisionAnswer): void {
    if (answer.type === "refused") return;
    if (this.entries.has(key)) this.entries.delete(key);
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { at: Date.now(), answer });
  }

  clear(): void {
    this.entries.clear();
  }
}

export const sharedDecisionCache = new DecisionCache();

/** Clears the shared in-memory decision answer cache (useful in tests). */
export function clearDecisionCache(): void {
  sharedDecisionCache.clear();
}
