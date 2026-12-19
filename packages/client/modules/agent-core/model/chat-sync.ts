import { saves } from "./chat-state.ts";
import { getCurrentScope, onScopeDispose, watch } from "vue";

/**
 * Other pages of the same origin learn that a chat was saved: an answer started in one page
 * is then rejoined in the others instead of staying cut off at the history they loaded.
 */
const channel =
  typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("projector:agent-chat");
const listeners = new Map<string, Set<() => void>>();

channel?.addEventListener("message", ({ data }) => {
  if (typeof data?.key !== "string") return;
  refreshChat(data.key);
});
import.meta.hot?.dispose(() => channel?.close());

export function refreshChat(key: string): void {
  for (const listener of listeners.get(key) ?? []) listener();
}

export function announceChat(key: string): void {
  channel?.postMessage({ key });
}

/**
 * Runs `sync` when another page saved the chat or this page becomes visible again, never twice
 * at once and not while `skip()` (the page is itself answering or saving: it is the newer writer).
 */
export function watchChat(key: string, skip: () => boolean, sync: () => Promise<void>): void {
  let syncing = false;
  let pending = false;
  let disposed = false;
  const flush = async () => {
    if (disposed || syncing || !pending || skip()) return;
    syncing = true;
    try {
      let saving;
      do {
        saving = saves.get(key);
        await saving?.catch(() => {});
      } while (!disposed && saving !== saves.get(key));
      if (disposed || skip()) return;
      pending = false;
      await sync();
    } finally {
      syncing = false;
      if (pending && !disposed && !skip()) void flush();
    }
  };
  const refresh = () => {
    pending = true;
    void flush();
  };
  watch(skip, () => void flush());
  const set = listeners.get(key) ?? new Set();
  listeners.set(key, set);
  set.add(refresh);
  const visible = () => {
    if (document.visibilityState === "visible") refresh();
  };
  const onServerChatChanged = (event: Event) => {
    const detail = (event as CustomEvent<{ chat?: unknown }>).detail;
    if (detail?.chat === key) refresh();
  };
  document.addEventListener("visibilitychange", visible);
  if (typeof window !== "undefined")
    window.addEventListener("projector:chat-changed", onServerChatChanged);
  if (getCurrentScope())
    onScopeDispose(() => {
      disposed = true;
      set.delete(refresh);
      document.removeEventListener("visibilitychange", visible);
      if (typeof window !== "undefined")
        window.removeEventListener("projector:chat-changed", onServerChatChanged);
    });
}
