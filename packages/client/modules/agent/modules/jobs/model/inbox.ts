import { computed, getCurrentScope, onScopeDispose, ref } from "vue";
import { notifyInbox } from "../../../../agent-core/index.ts";
import {
  fetchHubPresence,
  hubNoticeAllowed,
  normalizeHubPresence,
  type HubPresence,
} from "../../../../hub/index.ts";
import {
  inboxGroups,
  inboxHref,
  inboxNotices,
  inboxSourcesFromDevices,
  currentDeviceId,
  type InboxItem,
  type InboxSource,
} from "./inbox-view.ts";
import { loadSource, localItems, projectsOf } from "./inbox-load.ts";
import {
  isItemAttention,
  isItemUnread,
  markAllInboxItemsRead,
  markInboxItemRead,
  markOldFinishedAsRead,
} from "./inbox-read.ts";
import { feedError, onJobsFeedUpdate, useJobsFeed } from "./jobs-feed.ts";
import { trustNoticeUnread, useTrustNotices } from "./trust-notices.ts";

export * from "./inbox-view.ts";
export {
  isItemAcknowledgeable,
  isItemAttention,
  isItemUnread,
  markInboxItemRead,
} from "./inbox-read.ts";

const SOURCES_TTL_MS = 30_000;
const VISIBLE_STALE_MS = 30_000;

const hub = ref<HubPresence>({ devices: [], activity: {} });

function sourcesFor(presence: HubPresence): InboxSource[] {
  const current = currentDeviceId();
  if (current) return inboxSourcesFromDevices(presence.devices, current);
  const local = { id: "", name: "Это устройство", base: "", current: true };
  const remote = presence.relay
    ? inboxSourcesFromDevices(
        presence.devices.filter((device) => device.id !== presence.deviceId),
        "",
      )
    : [];
  return [local, ...remote];
}

export async function fetchInboxSources(): Promise<InboxSource[]> {
  try {
    hub.value = await fetchHubPresence();
  } catch {
    // A failed snapshot is transient; leave the last known sources available for retries.
  }
  return sourcesFor(hub.value);
}

const items = ref<InboxItem[]>([]);
const sources = ref<InboxSource[]>([{ id: "", name: "Это устройство", base: "", current: true }]);
const loading = ref(true);
const error = ref("");
const updatedAt = ref(0);
const cache = new Map<string, InboxItem[]>();
const seen = new Map<string, string>();
let firstLook = true;
let stopFeed: (() => void) | undefined;
let refreshing: Promise<void> | undefined;
let rerun = false;
let rerunAll = false;
let sourcesAt = 0;
let subscribers = 0;
let disposed = false;
const pendingSources = new Set<string>();
const failedSources = new Map<string, string>();

function drainSources(): void {
  if (disposed || refreshing || loading.value || !pendingSources.size) return;
  const ids = new Set(pendingSources);
  pendingSources.clear();
  void refresh(false, false, ids);
}

async function sourcesOf(fresh: boolean): Promise<InboxSource[]> {
  if (!fresh && sourcesAt && Date.now() - sourcesAt < SOURCES_TTL_MS) return sources.value;
  sources.value = await fetchInboxSources();
  sourcesAt = Date.now();
  return sources.value;
}

/** Rebuilds the list from the per-source cache; a source that failed keeps its last known items. */
function publishItems(list: readonly InboxSource[]): void {
  const next = list.flatMap((source) => cache.get(source.id) ?? []);
  if (firstLook) markOldFinishedAsRead(next);
  items.value = next;
  updatedAt.value = Date.now();
  const current = currentDeviceId();
  const byKey = new Map(next.map((item) => [item.key, item]));
  const notices = inboxNotices(seen, next, firstLook, (item) => inboxHref(item, list)).filter(
    (notice) => {
      const item = byKey.get(notice.key);
      return (
        !item || !item.sourceId || item.sourceId === current || hubNoticeAllowed(item.sourceId)
      );
    },
  );
  firstLook = false;
  for (const notice of notices) notifyInbox(notice.key, notice.title, notice.body, notice.href);
}

async function refresh(fresh = false, localOnly = false, ids?: ReadonlySet<string>): Promise<void> {
  if (refreshing) {
    if (fresh) {
      rerunAll = true;
      // The finally block starts the requested refresh before this promise settles.
      return refreshing.then(() => refreshing);
    }
    if (localOnly) rerun = true;
    return refreshing;
  }
  refreshing = (async () => {
    try {
      const list = await sourcesOf(fresh);
      if (disposed) return;
      const selected = list.filter((source) =>
        source.current ? !ids : !localOnly && (!ids || ids.has(source.id)),
      );
      const results = await Promise.allSettled(
        selected.map((source) => {
          // This page's own server pushes changes: its list comes from the shared feed.
          if (source.current)
            return projectsOf(source, fresh).then((projects) => localItems(source, projects));
          return loadSource(source, fresh);
        }),
      );
      if (disposed) return;
      results.forEach((result, index) => {
        const source = selected[index]!;
        if (!sources.value.some((current) => current.id === source.id)) return;
        if (result.status === "fulfilled") {
          cache.set(source.id, result.value);
          failedSources.delete(source.id);
        } else {
          failedSources.set(source.id, source.name);
        }
      });
      const failed = sources.value.flatMap(({ id }) => failedSources.get(id) ?? []);
      error.value = failed.length
        ? `Нет ответа: ${failed.join(", ")}. Показано последнее известное состояние.`
        : "";
      publishItems(sources.value);
    } catch (cause) {
      if (!disposed)
        error.value = cause instanceof Error ? cause.message : "Не удалось прочитать работы";
    } finally {
      if (!disposed) loading.value = false;
      refreshing = undefined;
      if (!disposed && rerunAll) {
        rerunAll = false;
        void refresh(true);
      } else if (!disposed && rerun) {
        rerun = false;
        void refresh(false, true);
      } else drainSources();
    }
  })();
  return refreshing;
}

function applyHubDevices(event: Event): void {
  const devices = (event as CustomEvent<{ devices?: unknown }>).detail?.devices;
  if (!Array.isArray(devices)) return;
  const previous = new Map(hub.value.devices.map((d) => [d.id, `${d.online}:${d.name}`]));
  const next = normalizeHubPresence({ devices }).devices;
  const changed =
    next.length !== previous.size ||
    next.some((d) => previous.get(d.id) !== `${d.online}:${d.name}`);
  hub.value = { ...hub.value, devices: next };
  sources.value = sourcesFor(hub.value);
  sourcesAt = Date.now();
  for (const id of Array.from(cache.keys())) {
    if (sources.value.some((source) => source.id === id)) continue;
    cache.delete(id);
    failedSources.delete(id);
  }
  publishItems(sources.value);
  if (!changed) return;
  if (!currentDeviceId() || hub.value.local) void refresh(true);
  else if (refreshing || loading.value) rerunAll = true;
  else void refresh();
}

function start() {
  disposed = false;
  void refresh();
  stopFeed = onJobsFeedUpdate(() => void refresh(false, true));
  const onVisible = () => {
    if (document.visibilityState === "visible" && Date.now() - updatedAt.value >= VISIBLE_STALE_MS)
      void refresh(true);
  };
  const onReconnect = () => void refresh(true);
  const onHubDevices = (event: Event) => applyHubDevices(event);
  const onHubActivity = (event: Event) => {
    const detail = (event as CustomEvent<{ deviceId?: unknown; at?: unknown }>).detail;
    const deviceId = detail?.deviceId;
    if (typeof deviceId !== "string") return;
    const at =
      typeof detail?.at === "number" && Number.isFinite(detail.at) ? detail.at : Date.now();
    hub.value = {
      ...hub.value,
      activity: { ...hub.value.activity, [deviceId]: at },
    };
    pendingSources.add(deviceId);
    drainSources();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("projector:events-open", onReconnect);
    window.addEventListener("projector:hub-devices", onHubDevices);
    window.addEventListener("projector:hub-activity", onHubActivity);
  }
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    document.removeEventListener("visibilitychange", onVisible);
    if (typeof window !== "undefined") {
      window.removeEventListener("projector:events-open", onReconnect);
      window.removeEventListener("projector:hub-devices", onHubDevices);
      window.removeEventListener("projector:hub-activity", onHubActivity);
    }
    stopFeed?.();
    stopFeed = undefined;
    sourcesAt = 0;
    rerun = false;
    rerunAll = false;
    pendingSources.clear();
    failedSources.clear();
  };
}

export const markAllInboxRead = (): void => markAllInboxItemsRead(items.value);

/** The header and the rail icon ask for the same number without starting a second poll. */
export const inboxAttention = () =>
  items.value.filter(isItemAttention).length + trustNoticeUnread();
export const inboxUnread = () => items.value.filter(isItemUnread).length;
export const inboxBadge = () => inboxAttention() + inboxUnread();

/** Requests of other devices, for the Hub section on the right rail. */
export const inboxRemoteAttention = () => {
  const current = currentDeviceId();
  return items.value.filter(
    (item) => !!item.sourceId && item.sourceId !== current && isItemAttention(item),
  ).length;
};

let stopPolling: (() => void) | undefined;

/** The one inbox of the page: the panel and the header bell share its polling and state. */
export function useAgentInbox() {
  const jobsFeed = useJobsFeed();
  const trust = useTrustNotices();
  if (!subscribers) stopPolling = start();
  subscribers++;
  if (getCurrentScope())
    onScopeDispose(() => {
      subscribers = Math.max(0, subscribers - 1);
      if (!subscribers) {
        stopPolling?.();
        stopPolling = undefined;
        disposed = true;
      }
    });
  const groups = computed(() => inboxGroups(items.value));
  const attention = computed(() => items.value.filter(isItemAttention).length + trust.unread.value);
  const unread = computed(() => items.value.filter(isItemUnread).length);
  const badgeCount = computed(() => attention.value + unread.value);
  const working = computed(() => items.value.filter((item) => item.category === "working").length);
  const finished = computed(
    () => items.value.filter((item) => item.category === "finished").length,
  );
  return {
    items,
    groups,
    sources,
    hub,
    loading,
    error: computed(() => [feedError.value, error.value].filter(Boolean).join(" ")),
    updatedAt,
    attention,
    unread,
    badgeCount,
    working,
    finished,
    notices: trust.notices,
    noticeUnread: trust.unread,
    isNoticeRead: trust.isRead,
    noticeHref: trust.noticeHref,
    markNoticeRead: trust.markRead,
    markAllNoticesRead: trust.markAllRead,
    restoreNotice: trust.restore,
    isUnread: isItemUnread,
    isAttention: isItemAttention,
    markRead: markInboxItemRead,
    markAllRead: markAllInboxRead,
    async refresh() {
      await Promise.all([jobsFeed.refresh(), trust.refresh()]);
      await refresh(true);
    },
    href: (item: InboxItem) => inboxHref(item, sources.value),
  };
}

import.meta.hot?.dispose(() => {
  stopPolling?.();
  stopPolling = undefined;
  disposed = true;
  subscribers = 0;
});
