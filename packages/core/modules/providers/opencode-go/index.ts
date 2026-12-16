/** Shared public constants for the OpenCode Go subscription provider. */
export const OPENCODE_GO_PROVIDER_KIND = "opencode-go";
export const OPENCODE_GO_PROVIDER_NAME = "OpenCode Go";
export const OPENCODE_GO_BASE_URL = "https://opencode.ai/inference/go/openai/v1";
export const OPENCODE_GO_USAGE_URL = "https://opencode.ai/inference/go/v1/usage";
export const OPENCODE_GO_CONSOLE_URL = "https://opencode.ai/docs/console/go";
export const OPENCODE_GO_DEFAULT_MODEL = "deepseek-v4.1-flash";
export const OPENCODE_GO_USER_AGENT = "projector";

export const OPENCODE_GO_WINDOWS = [
  { name: "rolling", label: "5 часов" },
  { name: "weekly", label: "Неделя" },
  { name: "monthly", label: "Месяц" },
] as const;

export type OpenCodeGoWindowName = (typeof OPENCODE_GO_WINDOWS)[number]["name"];

export interface OpenCodeGoMeter {
  usedPercent: number;
  resetsAt: number | null;
  limited: boolean;
}

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

function meter(value: unknown): OpenCodeGoMeter | null {
  const entry = record(value);
  const percent = entry?.percent;
  if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100)
    return null;
  if (entry?.status !== "ok" && entry?.status !== "rate-limited") return null;
  const reset = typeof entry.resetsAt === "string" ? Date.parse(entry.resetsAt) : NaN;
  const limited = entry.status === "rate-limited";
  return {
    usedPercent: limited ? 100 : percent,
    resetsAt: Number.isFinite(reset) && reset > 0 ? Math.floor(reset / 1000) : null,
    limited,
  };
}

/** Official Go usage payload: all three meters or nothing. */
export function parseOpenCodeGoUsage(
  payload: unknown,
): Record<OpenCodeGoWindowName, OpenCodeGoMeter> | null {
  const usage = record(record(payload)?.usage);
  const rolling = meter(usage?.rolling);
  const weekly = meter(usage?.weekly);
  const monthly = meter(usage?.monthly);
  return rolling && weekly && monthly ? { rolling, weekly, monthly } : null;
}
