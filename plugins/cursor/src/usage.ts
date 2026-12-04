import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { AgentBackend, AgentUsage, AgentUsageWindowDefinition } from "./api.ts";

export { readCursorAccessToken } from "./session.ts";

export type AssertUsageRegion = (timeoutMs?: number) => Promise<void>;
export type GrokUsageRunner = (timeoutMs: number) => Promise<string>;

const MONTH_SECONDS = 30 * 24 * 60 * 60;
const execFileAsync = promisify(execFile);

export const grokUsageWindows: readonly AgentUsageWindowDefinition[] = [
  {
    name: "total",
    label: "Всего",
    shortLabel: "вс",
    periodSeconds: MONTH_SECONDS,
    ticks: [7, 14, 21, 28].map((day) => (day / 30) * 100),
  },
];

interface GrokUsageWindow {
  usedPercent: number;
  resetsAt: number | null;
  limited: boolean;
}

type GrokWindows = Record<"total", GrokUsageWindow>;

async function runGrokUsage(timeoutMs: number): Promise<string> {
  const { stdout } = await execFileAsync("agent", ["usage", "--json"], {
    timeout: timeoutMs,
    killSignal: "SIGTERM",
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
}

export async function readGrokUsage(
  assertUsageRegion: AssertUsageRegion,
  timeoutMs = 10000,
  runner: GrokUsageRunner = runGrokUsage,
): Promise<unknown> {
  await assertUsageRegion(timeoutMs);
  try {
    return JSON.parse(await runner(timeoutMs));
  } catch {
    throw new Error("Не удалось получить лимиты Grok; выполните agent login");
  }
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
  if (typeof value !== "string" || !value.trim()) return null;
  const seconds = Date.parse(value) / 1000;
  return Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : null;
}

export function grokWindows(payload: unknown): GrokWindows | null {
  const body = record(payload);
  if (body?.status !== "ok") return null;
  const usedPercent = percent(body.usedPercent);
  if (usedPercent === null) return null;
  return {
    total: {
      usedPercent,
      resetsAt: resetsAt(body.resetsAt),
      limited: usedPercent >= 100,
    },
  };
}

export async function readGrokLimits(
  assertUsageRegion: AssertUsageRegion,
  now = Date.now(),
  runner?: GrokUsageRunner,
): Promise<AgentUsage> {
  try {
    const windows = grokWindows(await readGrokUsage(assertUsageRegion, 10000, runner));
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
