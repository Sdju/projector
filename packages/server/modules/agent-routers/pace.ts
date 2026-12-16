import {
  expectedUsagePercent,
  USAGE_PERIOD_SECONDS,
  limitPeriodSeconds,
  usagePaceTone,
  type AgentUsageWindowDefinition,
} from "@ai-projector/core/modules/usage-analytics/index.ts";
import type { ProviderUsage } from "../providers/index.ts";

/** Active quota window of a candidate; `hoursToReset` is absent when the reset time is unknown. */
export interface PaceWindow {
  readonly name: string;
  readonly remainingPercent: number;
  readonly hoursToReset?: number;
  readonly periodSeconds?: number;
}

export function paceOf(
  windows: Iterable<
    readonly [string, { used: number; resetsAt: number | null; limited: boolean } | null]
  >,
  checkedAt: number | undefined,
  now: number,
  definitions?: readonly AgentUsageWindowDefinition[],
) {
  if (!checkedAt || !Number.isFinite(checkedAt) || now - checkedAt > 900000) return;
  let worst: { delta: number; hot: boolean; reason: string } | undefined;
  const active: PaceWindow[] = [];
  for (const [name, w] of windows) {
    if (!w || (w.resetsAt && w.resetsAt <= now / 1000)) continue;
    const def = definitions?.find((d) => d.name === name);
    const label =
      def?.label ??
      (name === "weekly"
        ? "Неделя"
        : name === "monthly"
          ? "Месяц"
          : name === "rolling"
            ? USAGE_PERIOD_SECONDS.rolling / 3600 + " ч"
            : name);
    if (w.limited) return { exhausted: true, reason: label + " · квота исчерпана" };
    const period = def?.periodSeconds ?? limitPeriodSeconds(name);
    const resetsAt = w.resetsAt ?? (period ? now / 1000 + period : null);
    active.push({
      name,
      remainingPercent: Math.max(0, Math.min(100, 100 - w.used)),
      ...(resetsAt ? { hoursToReset: (resetsAt - now / 1000) / 3600 } : {}),
      ...(period ? { periodSeconds: period } : {}),
    });
    const plan = expectedUsagePercent(period, resetsAt, now);
    if (plan === null) continue;
    const delta = plan - w.used;
    const tone = usagePaceTone(w.used, resetsAt, period, now);
    if (!worst || delta < worst.delta)
      worst = {
        delta,
        hot: tone === "hot" || tone === "over",
        reason:
          label +
          " · потрачено " +
          Number(w.used.toFixed(1)) +
          "%, по плану " +
          Number(plan.toFixed(1)) +
          "%",
      };
  }
  return worst && { ...worst, windows: active };
}

export function providerPace(
  usage: ProviderUsage | undefined,
  remaining: number | undefined,
  now: number,
) {
  if (!usage) return;
  const windows = usage.windows ?? [];
  if (windows.length) {
    return paceOf(
      windows.map(
        (window) =>
          [
            window.name,
            {
              used: window.usedPercent,
              resetsAt: window.resetsAt,
              limited: window.limited,
            },
          ] as const,
      ),
      usage.checkedAt,
      now,
      windows.map((window) => ({
        name: window.name,
        label: window.label,
        shortLabel: window.label,
        periodSeconds: limitPeriodSeconds(window.name) ?? 0,
      })),
    );
  }
  if (!usage.period || remaining === undefined) return;
  const from = Date.parse(usage.period.from),
    to = Date.parse(usage.period.to);
  if (!(from <= now && now < to)) return;
  const periodSeconds = (to - from) / 1000;
  return paceOf(
    [["plan", { used: 100 - remaining, resetsAt: to / 1000, limited: remaining === 0 }]],
    usage.checkedAt,
    now,
    [{ name: "plan", label: "Подписка", shortLabel: "План", periodSeconds }],
  );
}
