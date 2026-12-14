/** Full cycle lengths: pace compares spent % to elapsed fraction of this maximum. */
export const USAGE_PERIOD_SECONDS = {
  hours5: 5 * 3600,
  week: 7 * 86400,
  month: 30 * 86400,
  rolling: 5 * 3600,
  weekly: 7 * 86400,
  monthly: 30 * 86400,
} as const;

const HOUR_SECONDS = 3600;
const DAY_SECONDS = 86400;
const WEEK_SECONDS = 7 * DAY_SECONDS;
const QUARTILE_TICKS = [25, 50, 75] as const;

/**
 * Meter marks for a limit window: the period's primary unit, not quartiles.
 * 5h → hours, week → days, month → weeks. The 100% edge is the bar itself.
 */
export function usageWindowTicks(periodSeconds: number): number[] {
  if (!Number.isFinite(periodSeconds) || periodSeconds <= 0) return [...QUARTILE_TICKS];
  const unit =
    periodSeconds <= 12 * HOUR_SECONDS
      ? HOUR_SECONDS
      : periodSeconds <= 14 * DAY_SECONDS
        ? DAY_SECONDS
        : WEEK_SECONDS;
  const ticks: number[] = [];
  for (let elapsed = unit; elapsed < periodSeconds; elapsed += unit) {
    ticks.push((elapsed / periodSeconds) * 100);
  }
  return ticks.length ? ticks : [...QUARTILE_TICKS];
}

/** Cycle length of a window name; adapters that expose other windows get no pace estimate. */
export function limitPeriodSeconds(window: string): number | null {
  if (window === "rolling") return USAGE_PERIOD_SECONDS.rolling;
  if (window === "weekly") return USAGE_PERIOD_SECONDS.weekly;
  if (window === "monthly") return USAGE_PERIOD_SECONDS.monthly;
  return null;
}

/** Blue spare → gray normal → yellow hot → red over. */
export type UsagePaceTone = "spare" | "normal" | "hot" | "over";

/**
 * Pace of limit spend vs time left until reset.
 * `periodSeconds` is the maximum time-to-reset at cycle start (week/month/5h).
 * Weekly and monthly windows are judged on a day-scale period; rolling uses hours.
 */
export function usagePaceTone(
  usedPercent: number,
  resetsAt: number | null | undefined,
  periodSeconds: number | null | undefined,
  now = Date.now(),
  limited = false,
): UsagePaceTone | null {
  if (!Number.isFinite(usedPercent) || usedPercent < 0) return null;
  if (!Number.isFinite(periodSeconds) || (periodSeconds ?? 0) <= 0) return null;
  if (limited || usedPercent >= 100) return "over";
  if (!resetsAt || !Number.isFinite(resetsAt)) return null;

  const remainingSeconds = Math.max(0, resetsAt - now / 1000);
  const remainingFraction = Math.min(1, remainingSeconds / periodSeconds!);
  const expectedUsed = (1 - remainingFraction) * 100;
  const delta = usedPercent - expectedUsed;

  if (delta <= -15) return "spare";
  if (delta <= 8) return "normal";
  if (delta <= 22) return "hot";
  return "over";
}

/** Expected spend by now, from the window length and its reset time. */
export function expectedUsagePercent(
  periodSeconds: number | null,
  resetsAt: number | null,
  now = Date.now(),
): number | null {
  if (!periodSeconds || !resetsAt) return null;
  const remainingSeconds = Math.max(0, resetsAt - now / 1000);
  return Math.min(100, Math.max(0, (1 - remainingSeconds / periodSeconds) * 100));
}
