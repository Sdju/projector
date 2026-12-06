/**
 * In-memory cooldown tracker for rate-limited / quota-exhausted router targets.
 * Shared across turns in the process so consecutive requests avoid hitting a known-exhausted target.
 */

const DEFAULT_COOLDOWN_SECONDS = 120;
const MAX_COOLDOWN_MS = 24 * 60 * 60 * 1_000;
const MAX_ENTRIES = 128;

const cooldowns = new Map<string, number>();

export function candidateCooldownKey(backend: string, selection?: Record<string, string>): string {
  const provider = selection?.provider?.trim() ?? "";
  const model = selection?.model?.trim() ?? "";
  return `${backend.trim()}|${provider}|${model}`;
}

export function markCandidateCooldown(
  key: string,
  options: { cooldownSeconds?: number; resetAt?: number | null; now?: number } = {},
): number {
  const now = options.now ?? Date.now();
  const seconds = options.cooldownSeconds ?? DEFAULT_COOLDOWN_SECONDS;
  if (seconds <= 0 && !options.resetAt) return now;
  const fallbackUntil = now + Math.max(0, seconds) * 1_000;
  const resetAt =
    typeof options.resetAt === "number" && Number.isFinite(options.resetAt) && options.resetAt > now
      ? Math.min(options.resetAt, now + MAX_COOLDOWN_MS)
      : undefined;
  const until = Math.max(fallbackUntil, resetAt ?? 0);
  if (until <= now) return now;
  if (!cooldowns.has(key) && cooldowns.size >= MAX_ENTRIES) {
    const oldest = cooldowns.keys().next().value;
    if (oldest !== undefined) cooldowns.delete(oldest);
  }
  cooldowns.set(key, until);
  return until;
}

export function candidateCooldownUntil(key: string, now = Date.now()): number | undefined {
  const until = cooldowns.get(key);
  if (until === undefined) return undefined;
  if (until <= now) {
    cooldowns.delete(key);
    return undefined;
  }
  return until;
}

export function clearRouterCooldowns(): void {
  cooldowns.clear();
}
