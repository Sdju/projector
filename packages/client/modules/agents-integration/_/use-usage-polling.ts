import { onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import {
  publishSharedSnapshot,
  readSharedSnapshot,
  subscribeSharedSnapshot,
} from "../../realtime/index.ts";

export interface UsagePollingOptions<T> {
  intervalMs?: number;
  nextCheckAt?: (value: T) => number;
}

const DEFAULT_INTERVAL_MS = 5 * 60_000;
const TURN_END_DEBOUNCE_MS = 2_000;

/**
 * One request at a time; hidden or unmounted indicators do not keep polling.
 * Shares snapshots across tabs via BroadcastChannel and refreshes promptly after an agent turn.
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

  function scheduleNext() {
    clearTimeout(timer);
    if (disposed) return;
    const nextCheckAt = usage.value && options.nextCheckAt?.(usage.value);
    timer = setTimeout(refresh, Math.max(interval, (nextCheckAt ?? 0) - Date.now()));
  }

  async function refresh() {
    if (disposed || controller || document.hidden) return;
    clearTimeout(timer);
    clearTimeout(turnTimer);
    controller = new AbortController();
    try {
      const response = await fetch(resolveUrl(), {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Usage unavailable");
      const value: T = await response.json();
      if (!disposed) {
        usage.value = value;
        failed.value = false;
        lastLoadedAt = Date.now();
        publishSharedSnapshot(syncKey(), value, lastLoadedAt);
      }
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
    turnTimer = setTimeout(() => void refresh(), TURN_END_DEBOUNCE_MS);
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
    if (typeof window !== "undefined")
      window.addEventListener("projector:agent-turn-end", onTurnEnd);
  });

  onBeforeUnmount(() => {
    disposed = true;
    clearTimeout(timer);
    clearTimeout(turnTimer);
    controller?.abort();
    stopShared?.();
    document.removeEventListener("visibilitychange", visibilityChanged);
    if (typeof window !== "undefined")
      window.removeEventListener("projector:agent-turn-end", onTurnEnd);
  });

  return { usage, failed, refresh };
}
