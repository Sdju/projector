import { onBeforeUnmount, onMounted, type Ref } from "vue";
import type { DockerSnapshot } from "@ai-projector/core/modules/docker/index.ts";
import {
  publishSharedSnapshot,
  readSharedSnapshot,
  subscribeSharedSnapshot,
} from "../realtime/index.ts";

/** Event-driven cross-tab sync for Docker snapshots: zero periodic polling in idle. */
export function useDockerSync(options: {
  projectId: string;
  enabled: boolean;
  busy: Ref<boolean>;
  snapshot: Ref<DockerSnapshot | undefined>;
  refresh: () => Promise<unknown>;
  onDispose: () => void;
}) {
  const key = `docker:${options.projectId}`;
  let disposed = false;
  let lastLoadedAt = 0;
  let stopShared: (() => void) | undefined;

  const publish = (data: DockerSnapshot) => {
    lastLoadedAt = Date.now();
    publishSharedSnapshot(key, data, lastLoadedAt);
  };
  const trigger = () => {
    if (!disposed && !document.hidden && !options.busy.value)
      void options.refresh().catch(() => {});
  };
  const onVisible = () => {
    if (Date.now() - lastLoadedAt >= 60_000) trigger();
  };

  onMounted(() => {
    if (!options.enabled) return;
    const cached = readSharedSnapshot<DockerSnapshot>(key, 30_000);
    if (cached) {
      options.snapshot.value = cached.data;
      lastLoadedAt = cached.at;
    } else trigger();
    stopShared = subscribeSharedSnapshot<DockerSnapshot>(key, (entry) => {
      if (disposed || entry.at <= lastLoadedAt) return;
      options.snapshot.value = entry.data;
      lastLoadedAt = entry.at;
    });
    window.addEventListener("projector:docker-changed", trigger);
    window.addEventListener("projector:events-open", trigger);
    document.addEventListener("visibilitychange", onVisible);
  });
  onBeforeUnmount(() => {
    disposed = true;
    options.onDispose();
    stopShared?.();
    window.removeEventListener("projector:docker-changed", trigger);
    window.removeEventListener("projector:events-open", trigger);
    document.removeEventListener("visibilitychange", onVisible);
  });
  return { publish };
}
