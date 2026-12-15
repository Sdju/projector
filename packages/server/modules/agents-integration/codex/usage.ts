import { createUsageCache } from "../_/usage-cache.ts";
import type {
  CodexUsage,
  CodexUsageWindow,
} from "@ai-projector/core/modules/agents-integration/codex/index.ts";
import { readCodexRateLimits } from "./cli.ts";

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;

function quotaWindow(payload: unknown, durationMins: number): CodexUsageWindow | null {
  const data = record(payload);
  const buckets = record(data?.rateLimitsByLimitId);
  const limits = record(buckets?.codex) ?? record(data?.rateLimits);
  for (const name of ["primary", "secondary"]) {
    const window = record(limits?.[name]);
    if (window?.windowDurationMins !== durationMins) continue;
    const used = window.usedPercent;
    if (typeof used !== "number" || !Number.isFinite(used) || used < 0 || used > 100) continue;
    const reset = window.resetsAt;
    return {
      usedPercent: used,
      windowDurationMins: window.windowDurationMins,
      resetsAt: typeof reset === "number" && Number.isFinite(reset) && reset > 0 ? reset : null,
    };
  }
  return null;
}

export function rollingWindow(payload: unknown): CodexUsageWindow | null {
  return quotaWindow(payload, 5 * 60);
}

export function weeklyWindow(payload: unknown): CodexUsageWindow | null {
  return quotaWindow(payload, 7 * 24 * 60);
}

const globalState = globalThis as typeof globalThis & {
  projectorCodexUsage?: { value?: CodexUsage; pending?: Promise<CodexUsage> };
};
const state = (globalState.projectorCodexUsage ??= {});

/** Share polls across workspaces and HMR; expose only normalized usage, never account data. */
export const codexUsage = createUsageCache(state, async (): Promise<CodexUsage> => {
  try {
    const payload = await readCodexRateLimits();
    const rolling = rollingWindow(payload);
    const weekly = weeklyWindow(payload);
    return {
      status: rolling || weekly ? "ready" : "unavailable",
      rolling,
      weekly,
      checkedAt: Date.now(),
      message: rolling || weekly ? null : "Лимиты Codex недоступны",
    };
  } catch (error) {
    return {
      status: "unavailable",
      rolling: null,
      weekly: null,
      checkedAt: Date.now(),
      message: error instanceof Error ? error.message : "Codex CLI недоступен",
    };
  }
});
