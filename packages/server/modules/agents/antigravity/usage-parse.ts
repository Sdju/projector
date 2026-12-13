import { stripVTControlCharacters } from "node:util";
import type {
  AntigravityUsage,
  AntigravityUsageWindow,
  AntigravityUsageWindowName,
} from "@ai-projector/core/modules/agents-integration/antigravity/index.ts";

const QUOTA_LINE =
  /^(.+?)\s+(Weekly|Five\s+Hour|5[- ]?Hour)\s+Limit\s+Remaining\s+(\d+(?:\.\d+)?)%(?:\s+(.+))?$/i;
const CLI_TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?\s*(Z|UTC|[+-]\d{2}(?::?\d{2})?)$/i;

const recordOf = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** Parses `agy usage` timestamps (`2026-12-01T14:44:02Z`, `2026-12-01 19:44 +05`); epoch 0 becomes `null`. */
export function parseAntigravityResetTime(raw: string | undefined): number | null {
  const value = raw?.trim();
  if (!value) return null;
  const match = CLI_TIMESTAMP.exec(value);
  let iso = value;
  if (match) {
    const [, date, hm, sec = "00", zone] = match;
    let offset = zone!.toUpperCase();
    if (offset === "UTC") offset = "Z";
    else if (/^[+-]\d{2}$/.test(offset)) offset = `${offset}:00`;
    else if (/^[+-]\d{4}$/.test(offset)) offset = `${offset.slice(0, 3)}:${offset.slice(3)}`;
    iso = `${date}T${hm}:${sec}${offset}`;
  }
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.floor(parsed / 1000);
}

function windowNameFromBucket(id: string, window: string): AntigravityUsageWindowName | null {
  const weekly = window === "weekly";
  const session = window === "5h";
  if (!weekly && !session) return null;
  if (id.startsWith("gemini-")) return weekly ? "geminiWeekly" : "geminiRolling";
  if (id.startsWith("3p-")) return weekly ? "thirdPartyWeekly" : "thirdPartyRolling";
  return null;
}

function windowNameOf(group: string, period: string): AntigravityUsageWindowName | null {
  const normalizedGroup = group.trim().toLowerCase();
  const weekly = period.trim().toLowerCase().startsWith("week");
  if (normalizedGroup.includes("gemini")) return weekly ? "geminiWeekly" : "geminiRolling";
  if (
    normalizedGroup.includes("claude") ||
    normalizedGroup.includes("gpt") ||
    normalizedGroup.includes("3p") ||
    normalizedGroup.includes("third")
  )
    return weekly ? "thirdPartyWeekly" : "thirdPartyRolling";
  return null;
}

function parseStructuredUsage(payload: unknown): AntigravityUsage["windows"] {
  const root = recordOf(payload);
  const data = recordOf(recordOf(root?.command)?.data) ?? root;
  const groups = Array.isArray(data?.groups) ? data.groups : [];
  const top = Array.isArray(data?.buckets) ? data.buckets : [];
  const buckets: unknown[] = [];
  for (const group of groups) {
    const entry = recordOf(group);
    if (Array.isArray(entry?.buckets)) buckets.push(...entry.buckets);
  }
  buckets.push(...top);
  const result: Partial<Record<AntigravityUsageWindowName, AntigravityUsageWindow>> = {};
  for (const item of buckets) {
    const bucket = recordOf(item);
    if (!bucket || bucket.disabled === true) continue;
    const id = typeof bucket.id === "string" ? bucket.id : "";
    const window = typeof bucket.window === "string" ? bucket.window : "";
    const name = windowNameFromBucket(id, window);
    if (!name) continue;
    const remaining = bucket.remaining_fraction;
    if (typeof remaining !== "number" || !Number.isFinite(remaining)) continue;
    const clamped = Math.max(0, Math.min(1, remaining));
    const entry: AntigravityUsageWindow = {
      usedPercent: Math.round((1 - clamped) * 10_000) / 100,
      resetsAt: parseAntigravityResetTime(
        typeof bucket.reset_time === "string" ? bucket.reset_time : undefined,
      ),
      limited: clamped <= 0,
    };
    const previous = result[name];
    if (!previous || entry.usedPercent > previous.usedPercent) result[name] = entry;
  }
  return Object.keys(result).length ? result : null;
}

function parsePlainUsage(output: string): AntigravityUsage["windows"] {
  const clean = stripVTControlCharacters(output);
  const result: Partial<Record<AntigravityUsageWindowName, AntigravityUsageWindow>> = {};
  for (const rawLine of clean.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = QUOTA_LINE.exec(line);
    if (!match) continue;
    const [, group, period, percentText, resetText] = match;
    const name = windowNameOf(group!, period!);
    if (!name) continue;
    const remaining = Number(percentText);
    if (!Number.isFinite(remaining)) continue;
    const clamped = Math.max(0, Math.min(100, remaining));
    const entry: AntigravityUsageWindow = {
      usedPercent: Math.round((100 - clamped) * 100) / 100,
      resetsAt: parseAntigravityResetTime(resetText),
      limited: clamped <= 0,
    };
    const previous = result[name];
    if (!previous || entry.usedPercent > previous.usedPercent) result[name] = entry;
  }
  return Object.keys(result).length ? result : null;
}

/**
 * Parses JSON (or plain-text fallback) stdout of `agy usage --json`, the equivalent
 * `agy -p "/usage" --output-format json` of older CLIs, or a plain `/usage` answer.
 */
export function parseAntigravityCliUsage(output: string): AntigravityUsage["windows"] {
  const trimmed = output.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const structured = parseStructuredUsage(parsed);
      if (structured) return structured;
      const root = recordOf(parsed);
      if (typeof root?.response === "string") return parsePlainUsage(root.response);
    } catch {
      // Fall through to plain-text parsing if stdout was not JSON.
    }
  }
  return parsePlainUsage(output);
}
