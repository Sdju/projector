import { agentUsageProvider, listAgentBackends } from "../agent/index.ts";
import { readAgentUsageLimits } from "../agent-usage/index.ts";
import { preferences } from "../preferences/index.ts";
import { broadcastEvent } from "../events/index.ts";
import { recordAgentLimits } from "../usage-analytics/index.ts";

const REFRESH_INTERVAL_MS = 10 * 60_000;
/** The first read waits for the server to settle; nothing needs limits at second zero. */
const FIRST_REFRESH_DELAY_MS = 20_000;
/** Sources start one after another, so several CLIs do not spawn in the same instant. */
const FIRST_STAGGER_MS = 5_000;
/** A missing sign-in or an old CLI must not spawn its probe on every tick. */
const RETRY_DELAYS_MS = [30 * 60_000, 60 * 60_000, 2 * 60 * 60_000] as const;

interface SourceState {
  value?: unknown;
  pending?: Promise<unknown>;
  failures: number;
  readAt: number;
  backoffUntil: number;
  timer?: ReturnType<typeof setTimeout>;
}

const host = globalThis as typeof globalThis & {
  projectorUsageWatch?: {
    states: Map<string, SourceState>;
    watching: boolean;
  };
};
const watch = (host.projectorUsageWatch ??= {
  states: new Map<string, SourceState>(),
  watching: false,
});

function stateOf(agent: string): SourceState {
  const known = watch.states.get(agent);
  if (known) return known;
  const state: SourceState = { failures: 0, readAt: 0, backoffUntil: 0 };
  watch.states.set(agent, state);
  return state;
}

/** Agents that declare how to read their limits; plugin agents join and leave the same list. */
function watchedAgents(): string[] {
  return listAgentBackends().flatMap(({ id }) => (agentUsageProvider(id) ? [id] : []));
}

/** Delay before the next scheduled read: one interval, or longer after failures. */
export function usageWatchDelay(failures: number): number {
  if (failures <= 0) return REFRESH_INTERVAL_MS;
  return RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length) - 1]!;
}

function isReady(value: unknown): boolean {
  return (value as { status?: unknown } | null)?.status === "ready";
}

/** The schedule follows the read that just happened, whether a tick, a route or the user asked. */
function rearm(agent: string): void {
  scheduleRead(agent, usageWatchDelay(stateOf(agent).failures));
}

/**
 * Reads one agent's limits and remembers the answer for the endpoints, the history and open pages.
 * Concurrent calls share one read. `fresh: true` is the user's refresh and skips both the interval
 * and the backoff; `fresh: "auto"` (after a turn, opening analytics) skips only the interval, so a
 * missing sign-in is not probed after every turn. Every provider normalizes its own answer, so a
 * failure is a regular `unavailable` snapshot and a defect still surfaces as an error instead of
 * being cached as a wrong shape.
 */
export function readWatchedUsage(
  agent: string,
  options: { fresh?: boolean | "auto" } = {},
): Promise<unknown> {
  if (!agentUsageProvider(agent)) return Promise.resolve(undefined);
  const state = stateOf(agent);
  if (state.pending) return state.pending;
  const now = Date.now();
  if (options.fresh !== true && state.value !== undefined) {
    if (now < state.backoffUntil) return Promise.resolve(state.value);
    if (!options.fresh && now - state.readAt < REFRESH_INTERVAL_MS)
      return Promise.resolve(state.value);
  }
  state.pending = Promise.resolve()
    .then(() => readAgentUsageLimits(agent))
    .then((value) => {
      state.readAt = Date.now();
      const ready = isReady(value);
      state.failures = ready ? 0 : state.failures + 1;
      state.backoffUntil = ready ? 0 : state.readAt + usageWatchDelay(state.failures);
      state.value = value;
      if (ready) recordAgentLimits(agent, value);
      broadcastEvent("agent-usage", { agent, usage: value });
      rearm(agent);
      return value;
    })
    .catch((error: unknown) => {
      state.readAt = Date.now();
      state.failures += 1;
      state.backoffUntil = state.readAt + usageWatchDelay(state.failures);
      rearm(agent);
      throw error;
    })
    .finally(() => {
      state.pending = undefined;
    });
  return state.pending;
}

/** Last answer of an agent without spawning anything; it lives until the server process exits. */
export function watchedUsage<T>(agent: string): T | undefined {
  return stateOf(agent).value as T | undefined;
}

function scheduleRead(agent: string, delayMs: number): void {
  if (!watch.watching) return;
  const state = stateOf(agent);
  if (state.timer !== undefined) clearTimeout(state.timer);
  const timer = setTimeout(() => void readTick(agent), delayMs);
  timer.unref();
  state.timer = timer;
}

/** Delay until the next read is due, counted from the last read; never sooner than one second. */
function dueDelay(state: SourceState): number {
  if (!state.readAt) return usageWatchDelay(state.failures);
  return Math.max(1000, state.readAt + usageWatchDelay(state.failures) - Date.now());
}

async function readTick(agent: string): Promise<void> {
  const state = stateOf(agent);
  state.timer = undefined;
  if (!watch.watching) return;
  // A plugin agent that left the registry is not watched any more.
  if (!agentUsageProvider(agent)) {
    watch.states.delete(agent);
    return;
  }
  // A disabled agent costs nothing: its sign-in stays untouched until the user turns it on.
  if ((await preferences()).disabledAgents.includes(agent)) {
    scheduleRead(agent, usageWatchDelay(state.failures));
    return;
  }
  try {
    await readWatchedUsage(agent);
  } catch {
    // The failed read is already counted; the backoff decides when to try again.
  }
  // A read re-arms itself; one served from the cache still needs the next tick.
  if (state.timer === undefined) scheduleRead(agent, dueDelay(state));
}

/**
 * Keeps every agent with a limits provider fresh while Projector runs: the first read shortly
 * after start (staggered), then every ten minutes, or later after failures. Reads are the agents'
 * own adapters — a local CLI call or an HTTP request — the endpoints serve the cache and pages
 * receive every answer as one `agent-usage` event. Calling this again (a dev reload after a stop,
 * a plugin that just joined) arms only agents without a timer; a read one resumes on its schedule.
 */
export function startUsageWatch(): void {
  watch.watching = true;
  let index = 0;
  for (const agent of watchedAgents()) {
    const state = stateOf(agent);
    if (state.timer === undefined)
      scheduleRead(
        agent,
        state.readAt ? dueDelay(state) : FIRST_REFRESH_DELAY_MS + index * FIRST_STAGGER_MS,
      );
    index += 1;
  }
}

export function stopUsageWatch(): void {
  watch.watching = false;
  for (const state of watch.states.values()) {
    if (state.timer !== undefined) clearTimeout(state.timer);
    state.timer = undefined;
  }
}

/** Test helper: forgets every cached answer, backoff and scheduled read. */
export function resetUsageWatch(): void {
  stopUsageWatch();
  watch.states.clear();
}
