import type { AgentBackend, AgentUsage, AgentUsageWindowDefinition } from "./api.ts";
import { cursorPostJson, readCursorAccessToken } from "./session.ts";

export { readCursorAccessToken } from "./session.ts";

/** Server-side region gate passed in by `api.network`; the plugin never probes it itself. */
export type AssertUsageRegion = (timeoutMs?: number) => Promise<void>;

export const GROK_USAGE_URL =
  "https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage";
const MONTH_SECONDS = 30 * 24 * 60 * 60;

const GROK_AUTO_MODEL = /^(auto|default|(?:cursor-)?grok|composer|vega)(?:$|[^a-z])/i;

export const selectGrokUsageWindows: NonNullable<AgentBackend["selectUsageWindows"]> = (
  { model },
  names,
) => {
  if (!names.includes("auto") && !names.includes("api")) return names;
  return [!model || GROK_AUTO_MODEL.test(model) ? "auto" : "api"];
};

export const grokUsageWindows: readonly AgentUsageWindowDefinition[] = [
  {
    name: "auto",
    label: "Модели Grok",
    shortLabel: "мес",
    group: "Модели Grok",
    groupShort: "Grok",
    periodSeconds: MONTH_SECONDS,
    ticks: [7, 14, 21, 28].map((day) => (day / 30) * 100),
  },
  {
    name: "api",
    label: "Другие модели",
    shortLabel: "мес",
    group: "Другие модели",
    groupShort: "Другие",
    periodSeconds: MONTH_SECONDS,
    ticks: [7, 14, 21, 28].map((day) => (day / 30) * 100),
  },
];

interface GrokUsageWindow {
  usedPercent: number;
  resetsAt: number | null;
  limited: boolean;
}

type GrokWindows = Record<"auto" | "api", GrokUsageWindow>;

/** Fixed official destination, bounded request, no upstream body in errors. */
export async function readGrokUsage(
  assertUsageRegion: AssertUsageRegion,
  timeoutMs = 10000,
): Promise<unknown> {
  const token = await readCursorAccessToken();
  await assertUsageRegion(timeoutMs);
  return cursorPostJson(
    GROK_USAGE_URL,
    "{}",
    {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Content-Type": "application/json",
      "Connect-Protocol-Version": "1",
    },
    timeoutMs,
    "Не удалось получить лимиты Grok",
  );
}

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

function percent(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.min(100, value);
}

function resetsAt(value: unknown): number | null {
  if (typeof value === "string" && value.trim()) {
    const ms = Number(value);
    if (Number.isFinite(ms) && ms > 0) return Math.floor(ms > 1e12 ? ms / 1000 : ms);
    const parsed = Date.parse(value) / 1000;
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0)
    return Math.floor(value > 1e12 ? value / 1000 : value);
  return null;
}

export function grokWindows(payload: unknown): GrokWindows | null {
  const body = record(payload);
  const plan = record(body?.planUsage);
  if (!plan) return null;
  const reset = resetsAt(body?.billingCycleEnd);
  function window(name: "autoPercentUsed" | "apiPercentUsed"): GrokUsageWindow | null {
    const used = percent(plan?.[name]);
    if (used === null) return null;
    return { usedPercent: used, resetsAt: reset, limited: used >= 100 };
  }
  const auto = window("autoPercentUsed");
  const api = window("apiPercentUsed");
  return auto && api ? { auto, api } : null;
}

export async function readGrokLimits(
  assertUsageRegion: AssertUsageRegion,
  now = Date.now(),
): Promise<AgentUsage> {
  try {
    const windows = grokWindows(await readGrokUsage(assertUsageRegion));
    return windows
      ? { status: "ready", windows, checkedAt: now }
      : {
          status: "unavailable",
          windows: null,
          checkedAt: now,
          message: "Лимиты Grok недоступны",
        };
  } catch (error) {
    return {
      status: "unavailable",
      windows: null,
      checkedAt: now,
      message: error instanceof Error ? error.message : "Grok недоступен",
    };
  }
}

export function createGrokUsageProvider(
  assertUsageRegion: AssertUsageRegion,
  read: (checkedAt?: number) => Promise<AgentUsage> = (checkedAt) =>
    readGrokLimits(assertUsageRegion, checkedAt),
): NonNullable<AgentBackend["usage"]> {
  return {
    kind: "function",
    read,
    timeoutMs: 25_000,
  };
}
