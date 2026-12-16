import { createHash } from "node:crypto";
import { HttpError } from "../http/index.ts";
import { resolveOpenAIProvider } from "./provider-store.ts";
import { providerUsageResolver } from "./usage-registry.ts";
import type {
  ProviderUsage,
  ProviderUsageQuota,
  ProviderUsageResolver,
  ProviderUsageWindow,
} from "./usage-registry.ts";

const READ_TIMEOUT_MS = 30_000;
const READY_TTL_MS = 60_000;
const FAILED_TTL_MS = 15_000;
const MAX_CACHE_ENTRIES = 32;
const MAX_QUOTAS = 100;
const DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;

interface CacheEntry {
  value?: ProviderUsage;
  pending?: Promise<ProviderUsage>;
}

const cache = new Map<string, CacheEntry>();

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function shortText(value: unknown, limit: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, limit) : null;
}

function decimalText(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && DECIMAL_RE.test(trimmed) ? trimmed.slice(0, 32) : null;
}

function unavailableUsage(message: string): ProviderUsage {
  return {
    status: "unavailable",
    period: null,
    currency: null,
    spend: null,
    quotas: [],
    windows: [],
    plan: null,
    credits: null,
    checkedAt: Date.now(),
    message: message.trim().slice(0, 300),
  };
}

/** Sanitizes a usage reading from a built-in or plugin resolver, dropping unsafe fields. */
export function normalizeUsage(value: unknown): ProviderUsage {
  const payload = asRecord(value);
  if (!payload) return unavailableUsage("Некорректный ответ расхода провайдера");
  const status = payload.status === "ready" ? "ready" : "unavailable";
  const message = shortText(payload.message, 300);
  const checkedAt = Date.now();
  if (status !== "ready") {
    return {
      status: "unavailable",
      period: null,
      currency: null,
      spend: null,
      quotas: [],
      windows: [],
      plan: null,
      credits: null,
      checkedAt,
      message,
    };
  }
  const periodObj = asRecord(payload.period);
  const periodFrom = shortText(periodObj?.from, 64);
  const periodTo = shortText(periodObj?.to, 64);
  const period = periodFrom && periodTo ? { from: periodFrom, to: periodTo } : null;

  const currency = shortText(payload.currency, 16);
  const spend = decimalText(payload.spend);
  const plan = shortText(payload.plan, 120);

  const creditsObj = asRecord(payload.credits);
  const credits =
    typeof creditsObj?.total === "number" &&
    Number.isFinite(creditsObj.total) &&
    typeof creditsObj?.remaining === "number" &&
    Number.isFinite(creditsObj.remaining)
      ? { total: creditsObj.total, remaining: creditsObj.remaining }
      : null;

  const quotas: ProviderUsageQuota[] = [];
  if (Array.isArray(payload.quotas)) {
    for (const item of payload.quotas.slice(0, MAX_QUOTAS)) {
      const entry = asRecord(item);
      const modelId = shortText(entry?.modelId, 120);
      if (!modelId) continue;
      const percent =
        typeof entry?.percent === "number" && Number.isFinite(entry.percent)
          ? Math.min(100, Math.max(0, entry.percent))
          : null;
      quotas.push({
        modelId,
        remaining: shortText(entry?.remaining, 64),
        total: shortText(entry?.total, 64),
        unit: shortText(entry?.unit, 32),
        percent,
        status: shortText(entry?.status, 64),
      });
    }
  }

  const windows: ProviderUsageWindow[] = [];
  if (Array.isArray(payload.windows)) {
    for (const item of payload.windows.slice(0, 8)) {
      const entry = asRecord(item);
      const name = shortText(entry?.name, 32);
      const label = shortText(entry?.label, 64);
      const usedPercent =
        typeof entry?.usedPercent === "number" && Number.isFinite(entry.usedPercent)
          ? Math.min(100, Math.max(0, entry.usedPercent))
          : null;
      if (!name || !label || usedPercent === null) continue;
      const reset =
        typeof entry?.resetsAt === "number" && Number.isFinite(entry.resetsAt) && entry.resetsAt > 0
          ? Math.floor(entry.resetsAt)
          : null;
      windows.push({
        name,
        label,
        usedPercent,
        resetsAt: reset,
        limited: entry?.limited === true,
      });
    }
  }

  return {
    status: "ready",
    period,
    currency,
    spend,
    quotas,
    windows,
    plan,
    credits,
    checkedAt,
    message,
  };
}

async function loadUsage(
  resolver: ProviderUsageResolver,
  provider: Awaited<ReturnType<typeof resolveOpenAIProvider>>,
): Promise<ProviderUsage> {
  try {
    const raw = await resolver.read({
      id: provider.id,
      name: provider.name,
      kind: provider.kind,
      url: provider.url,
      apiKey: provider.apiKey,
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    return normalizeUsage(raw);
  } catch (error) {
    console.error(
      `Провайдер ${provider.id}: расход недоступен: ${error instanceof Error ? error.message : String(error)}`,
    );
    return unavailableUsage("Не удалось получить расход провайдера");
  }
}

/** Расход выбранного (по умолчанию активного) провайдера через зарегистрированный читатель. */
export async function providerUsage(providerId?: string): Promise<ProviderUsage> {
  const provider = await resolveOpenAIProvider({ providerId });
  const resolver = providerUsageResolver(provider.kind);
  if (!resolver) throw new HttpError(400, `Вид провайдера «${provider.kind}» не отдаёт расход`);
  const key = createHash("sha256")
    .update(`${provider.id}\n${provider.kind}\n${provider.url}\n${provider.apiKey}`)
    .digest("hex");
  const entry = cache.get(key) ?? {};
  if (!cache.has(key) && cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, entry);
  if (entry.pending) return entry.pending;
  const ttl = entry.value?.status === "ready" ? READY_TTL_MS : FAILED_TTL_MS;
  if (entry.value && Date.now() < entry.value.checkedAt + ttl) return entry.value;
  entry.pending = loadUsage(resolver, provider)
    .then((value) => (entry.value = value))
    .finally(() => {
      entry.pending = undefined;
    });
  return entry.pending;
}

/** Clears cached usage readings (primarily for tests). */
export function clearProviderUsageCache(): void {
  cache.clear();
}
