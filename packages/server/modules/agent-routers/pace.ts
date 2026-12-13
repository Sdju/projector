import {
  expectedUsagePercent,
  USAGE_PERIOD_SECONDS,
  limitPeriodSeconds,
  usagePaceTone,
} from "@ai-projector/core/modules/usage-analytics/index.ts";
import type { ProviderUsage } from "../providers/index.ts";
import { listAgentBackends } from "../agent/index.ts";
import { readAgentUsageLimits } from "../agent-usage/index.ts";
import { codexUsage } from "../agents-integration/codex/index.ts";
import { kimiUsage } from "../agents-integration/kimi/index.ts";
import { openCodeUsage } from "../agents-integration/opencode/index.ts";
import {
  recordAgentLimits,
  usageWindowsOf,
  readLatestLimitSamples,
} from "../usage-analytics/index.ts";

export async function readLimits(id: string): Promise<unknown> {
  // Antigravity refresh is explicitly user initiated.
  if (id === "antigravity") {
    const samples = readLatestLimitSamples().filter((s) => s.agent === id);
    const checkedAt = Math.max(...samples.map((s) => s.at));
    return {
      status: "ready",
      checkedAt,
      windows: Object.fromEntries(
        samples
          .filter((s) => s.at === checkedAt)
          .map((s) => [
            s.window,
            { usedPercent: s.used, resetsAt: s.resetsAt, limited: s.limited },
          ]),
      ),
    };
  }
  const value = await (id === "codex"
    ? codexUsage()
    : id === "kimi"
      ? kimiUsage()
      : id === "opencode"
        ? openCodeUsage()
        : readAgentUsageLimits(id));
  recordAgentLimits(id, value);
  return value;
}

const GROK_AUTO_MODEL = /^(auto|default|(?:cursor-)?grok|composer|vega)(?:$|[^a-z])/i;

export function paceOf(
  id: string,
  value: unknown,
  now: number,
  model = "",
  definitions = listAgentBackends().find((a) => a.id === id)?.usageWindows,
) {
  if (id === "opencode" && !model.startsWith("opencode-go/")) return;
  const windows = usageWindowsOf(value);
  const group =
    id === "antigravity"
      ? /gemini/i.test(model)
        ? "gemini"
        : /claude|gpt/i.test(model)
          ? "thirdParty"
          : null
      : id === "cursor" && (windows.has("auto") || windows.has("api"))
        ? !model || GROK_AUTO_MODEL.test(model)
          ? "auto"
          : "api"
        : undefined;
  if (group === null) return;
  const checkedAt = (value as { checkedAt?: number } | undefined)?.checkedAt;
  if (!checkedAt || !Number.isFinite(checkedAt) || now - checkedAt > 900000) return;
  let worst: { delta: number; hot: boolean; reason: string } | undefined;
  for (const [name, w] of windows) {
    if (group && (id === "antigravity" ? !name.startsWith(group) : name !== group)) continue;
    if (!w || (w.resetsAt && w.resetsAt <= now / 1000)) continue;
    const def = definitions?.find((d) => d.name === name);
    const standard = id === "antigravity" && group ? name.slice(group.length).toLowerCase() : name;
    const label =
      def?.label ??
      (standard === "weekly"
        ? "Неделя"
        : standard === "monthly"
          ? "Месяц"
          : standard === "rolling"
            ? USAGE_PERIOD_SECONDS.rolling / 3600 + " ч"
            : name);
    if (w.limited) return { exhausted: true, reason: label + " · квота исчерпана" };
    const period =
      def?.periodSeconds ??
      limitPeriodSeconds(
        id === "cursor" && (name === "auto" || name === "api") ? "monthly" : standard,
      );
    const plan = expectedUsagePercent(period, w.resetsAt, now);
    if (plan === null) continue;
    const delta = plan - w.used;
    const tone = usagePaceTone(w.used, w.resetsAt, period, now);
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
  return worst;
}

export function providerPace(
  usage: ProviderUsage | undefined,
  remaining: number | undefined,
  now: number,
) {
  if (!usage?.period || remaining === undefined) return;
  const from = Date.parse(usage.period.from),
    to = Date.parse(usage.period.to);
  if (!(from <= now && now < to)) return;
  const periodSeconds = (to - from) / 1000;
  return paceOf(
    "projector",
    {
      status: "ready",
      checkedAt: usage.checkedAt,
      windows: { plan: { usedPercent: 100 - remaining, resetsAt: to / 1000 } },
    },
    now,
    "",
    [{ name: "plan", label: "Подписка", shortLabel: "План", periodSeconds }],
  );
}
