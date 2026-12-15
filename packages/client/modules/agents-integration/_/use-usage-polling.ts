import { onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { discardResponseBody } from "../../../common/utilities/response-body.ts";
import {
  publishSharedSnapshot,
  readSharedSnapshot,
  subscribeSharedSnapshot,
} from "../../realtime/index.ts";

export interface UsagePollingOptions<T> {
  intervalMs?: number;
  nextCheckAt?: (value: T) => number;
  /**
   * Backend id of the server's usage watch. Its `agent-usage` events update the indicator at once,
   * and the turn-end refresh asks for a fresh read instead of the cached answer.
   */
  watch?: string;
}

const DEFAULT_INTERVAL_MS = 5 * 60_000;
const TURN_END_DEBOUNCE_MS = 2_000;

/**
 * Asks the server watch for a new read: `user` skips its interval and backoff, `auto` (after a
 * turn, opening analytics) skips only the interval so a failing sign-in is not probed every turn.
 */
export function withUsageFresh(url: string, mode: "user" | "auto"): string {
  return `${url}${url.includes("?") ? "&" : "?"}fresh=${mode === "user" ? "1" : "auto"}`;
}

/**
 * One request at a time; hidden or unmounted indicators do not keep polling.
 * Shares snapshots across tabs via BroadcastChannel, applies pushed `agent-usage` answers and
 * refreshes promptly — with a fresh read — after an agent turn.
 */
export function useUsagePolling<T>(
  url: string | (() => string),
  options: UsagePollingOptions<T> = {},
) {
  const usage = shallowRef<T | null>(null);
  const failed = ref(false);
  const interval = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let turnTimer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;
  let disposed = false;
  let lastLoadedAt = 0;
  let stopShared: (() => void) | undefined;

  const resolveUrl = () => (typeof url === "function" ? url() : url);
  const syncKey = () => `usage:${resolveUrl()}`;

  function accept(value: T, at: number) {
    usage.value = value;
    failed.value = false;
    lastLoadedAt = at;
    publishSharedSnapshot(syncKey(), value, at);
  }

  function scheduleNext() {
    clearTimeout(timer);
    if (disposed) return;
    const nextCheckAt = usage.value && options.nextCheckAt?.(usage.value);
    timer = setTimeout(() => void refresh(), Math.max(interval, (nextCheckAt ?? 0) - Date.now()));
  }

  async function refresh(fresh?: "user" | "auto") {
    if (disposed || controller || document.hidden) return;
    clearTimeout(timer);
    clearTimeout(turnTimer);
    controller = new AbortController();
    try {
      const response = await fetch(fresh ? withUsageFresh(resolveUrl(), fresh) : resolveUrl(), {
        signal: controller.signal,
      });
      if (!response.ok) {
        await discardResponseBody(response);
        throw new Error("Usage unavailable");
      }
      const value: T = await response.json();
      if (!disposed) accept(value, Date.now());
    } catch {
      if (!disposed) failed.value = true;
    } finally {
      controller = undefined;
      scheduleNext();
    }
  }

  function visibilityChanged() {
    if (!document.hidden) void refresh();
  }

  function onTurnEnd() {
    if (disposed || document.hidden) return;
    clearTimeout(turnTimer);
    // A watched agent gets a new measurement; the others read their endpoint as before.
    turnTimer = setTimeout(
      () => void refresh(options.watch !== undefined ? "auto" : undefined),
      TURN_END_DEBOUNCE_MS,
    );
  }

  /** The server watch already measured: the page does not wait for its next cached read. */
  function onUsageEvent(event: Event) {
    if (disposed || !options.watch) return;
    const detail = (event as CustomEvent<{ agent?: unknown; usage?: unknown }>).detail;
    if (!detail || detail.agent !== options.watch || detail.usage == null) return;
    accept(detail.usage as T, Date.now());
    scheduleNext();
  }

  onMounted(() => {
    const key = syncKey();
    const cached = readSharedSnapshot<T>(key, interval);
    if (cached) {
      usage.value = cached.data;
      failed.value = false;
      lastLoadedAt = cached.at;
      scheduleNext();
    } else {
      void refresh();
    }
    stopShared = subscribeSharedSnapshot<T>(key, (entry) => {
      if (disposed || entry.at <= lastLoadedAt) return;
      usage.value = entry.data;
      failed.value = false;
      lastLoadedAt = entry.at;
      scheduleNext();
    });
    document.addEventListener("visibilitychange", visibilityChanged);
    if (typeof window !== "undefined") {
      window.addEventListener("projector:agent-turn-end", onTurnEnd);
      window.addEventListener("projector:agent-usage", onUsageEvent);
    }
  });

  onBeforeUnmount(() => {
    disposed = true;
    clearTimeout(timer);
    clearTimeout(turnTimer);
    controller?.abort();
    stopShared?.();
    document.removeEventListener("visibilitychange", visibilityChanged);
    if (typeof window !== "undefined") {
      window.removeEventListener("projector:agent-turn-end", onTurnEnd);
      window.removeEventListener("projector:agent-usage", onUsageEvent);
    }
  });

  return { usage, failed, refresh };
}
