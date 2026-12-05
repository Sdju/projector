<script setup lang="ts">
import { onBeforeUnmount } from "vue";
import type { DisposableLike } from "@ai-projector/plugin-api";
import { deviceBase } from "../../../common/utilities/device-url.ts";
import { reportIssue, runtimeOverlays, type ActiveOverlay } from "../store.ts";

const props = defineProps<{
  onCommand?: (id: string, args?: unknown) => unknown;
}>();

interface MountedOverlay {
  instance: number;
  stop(): void;
}

const mounted = new Map<string, MountedOverlay>();

function toDisposer(result: DisposableLike): (() => void) | undefined {
  if (typeof result === "function") return result;
  if (result && typeof result === "object" && typeof result.dispose === "function")
    return () => result.dispose();
  return undefined;
}

function unmountKey(key: string) {
  const existing = mounted.get(key);
  if (!existing) return;
  mounted.delete(key);
  existing.stop();
}

function bindOverlay(overlay: ActiveOverlay, raw: unknown) {
  const element = raw instanceof HTMLElement ? raw : null;
  if (!element) {
    unmountKey(overlay.key);
    return;
  }
  const current = mounted.get(overlay.key);
  if (current?.instance === overlay.instance) return;
  unmountKey(overlay.key);

  const controller = new AbortController();
  let disposed = false;
  let innerDispose: (() => void) | undefined;
  const stop = () => {
    if (disposed) return;
    disposed = true;
    controller.abort();
    try {
      innerDispose?.();
    } catch (error) {
      reportIssue({
        plugin: overlay.packageName,
        phase: "cleanup",
        message: error instanceof Error ? error.message : "Ошибка очистки overlay плагина",
      });
    }
    element.replaceChildren();
  };
  mounted.set(overlay.key, { instance: overlay.instance, stop });

  Promise.resolve()
    .then(() =>
      overlay.mount(element, {
        device: deviceBase().split("/")[2] ?? "",
        signal: controller.signal,
        assetUrl: overlay.assetUrl,
        commands: {
          run: async (id: string, args?: unknown) => props.onCommand?.(id, args),
        },
      }),
    )
    .then((result) => {
      const fn = toDisposer(result);
      if (disposed) fn?.();
      else innerDispose = fn;
    })
    .catch((error: unknown) => {
      reportIssue({
        plugin: overlay.packageName,
        phase: "contribution",
        message: error instanceof Error ? error.message : "Ошибка монтирования overlay плагина",
      });
    });
}

onBeforeUnmount(() => {
  for (const key of mounted.keys()) unmountKey(key);
});
</script>

<template>
  <div class="plugin-overlay-host" data-plugin-slot="shell.overlay">
    <div
      v-for="overlay in runtimeOverlays"
      :key="`${overlay.key}:${overlay.instance}`"
      class="plugin-overlay-item"
      :data-plugin-overlay="overlay.key"
      :ref="(el) => bindOverlay(overlay, el)"
    />
  </div>
</template>

<style scoped>
.plugin-overlay-host {
  position: fixed;
  inset: 0;
  z-index: var(--z-popover, 100);
  pointer-events: none;
}
.plugin-overlay-item {
  pointer-events: none;
}
</style>
