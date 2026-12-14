/**
 * Cross-tab resource cache and broadcast channel.
 * When one tab fetches a fresh snapshot for a key, every other tab on the same origin receives it
 * immediately without issuing duplicate HTTP requests.
 */
interface SyncEnvelope<T> {
  key: string;
  at: number;
  data: T;
}

const CHANNEL_NAME = "projector:live-sync:v1";
const listeners = new Map<string, Set<(entry: SyncEnvelope<unknown>) => void>>();
const latest = new Map<string, SyncEnvelope<unknown>>();
let channel: BroadcastChannel | null | undefined;

function bus(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  if (typeof BroadcastChannel === "undefined") {
    channel = null;
    return null;
  }
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<SyncEnvelope<unknown>>) => {
      const payload = event.data;
      if (!payload || typeof payload.key !== "string" || typeof payload.at !== "number") return;
      const current = latest.get(payload.key);
      if (current && current.at >= payload.at) return;
      latest.set(payload.key, payload);
      const subs = listeners.get(payload.key);
      if (subs) for (const fn of subs) fn(payload);
    };
  } catch {
    channel = null;
  }
  return channel;
}

export function publishSharedSnapshot<T>(key: string, data: T, at = Date.now()): void {
  const envelope: SyncEnvelope<T> = { key, at, data };
  try {
    bus()?.postMessage(envelope);
  } catch {
    // Non-cloneable payload or closed channel.
  }
}

export function readSharedSnapshot<T>(key: string, maxAgeMs?: number): SyncEnvelope<T> | undefined {
  const entry = latest.get(key) as SyncEnvelope<T> | undefined;
  if (!entry) return undefined;
  if (maxAgeMs !== undefined && Date.now() - entry.at > maxAgeMs) return undefined;
  return entry;
}

export function subscribeSharedSnapshot<T>(
  key: string,
  listener: (entry: SyncEnvelope<T>) => void,
): () => void {
  bus();
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  const wrapped = listener as (entry: SyncEnvelope<unknown>) => void;
  set.add(wrapped);
  return () => {
    set?.delete(wrapped);
    if (set && set.size === 0) listeners.delete(key);
  };
}
