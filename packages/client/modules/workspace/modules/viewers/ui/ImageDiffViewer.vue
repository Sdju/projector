<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { formatByteSize } from "@ai-projector/core/modules/workspace/index.ts";
import { ImageViewport } from "../../../../ui/ImageViewport/index.ts";
import { UiButton } from "../../../../ui/UiButton/index.ts";
import { UiPanel } from "../../../../ui/UiPanel/index.ts";

/** Сравнение изображений (рядом, было, стало) с фоллбеком на одну доступную версию. */
const props = defineProps<{
  path: string;
  originalPath?: string;
  originalSrc?: string;
  modifiedSrc?: string;
  originalLabel: string;
  modifiedLabel: string;
  originalSize?: number;
  modifiedSize?: number;
  status?: string;
}>();

const mode = ref<"split" | "original" | "modified">("split");
const hasBoth = computed(() => Boolean(props.originalSrc && props.modifiedSrc));
const modes = computed(() => [
  { id: "split" as const, text: "Рядом" },
  { id: "original" as const, text: `Было (${props.originalLabel})` },
  { id: "modified" as const, text: `Стало (${props.modifiedLabel})` },
]);

watch(
  () => [props.path, props.originalPath, props.originalLabel, props.modifiedLabel],
  () => {
    mode.value = "split";
  },
);

const sizeSummary = computed(() => {
  const before = formatByteSize(props.originalSize);
  const after = formatByteSize(props.modifiedSize);
  return before && after ? `${before} → ${after}` : after || before;
});

const singleNotice = computed(() => {
  if (props.modifiedSrc && !props.originalSrc)
    return props.status === "A" || props.status === "?"
      ? `Новый файл · ${props.modifiedLabel}`
      : `Сравнение недоступно — показана актуальная версия (${props.modifiedLabel})`;
  if (props.originalSrc && !props.modifiedSrc)
    return props.status === "D"
      ? `Файл удалён · показана предыдущая версия (${props.originalLabel})`
      : `Сравнение недоступно — показана предыдущая версия (${props.originalLabel})`;
  return "";
});

interface DiffPane {
  side: string;
  badge: string;
  cls: string;
  head: string;
  src: string;
  alt: string;
  label: string;
  size: string;
  id: string;
}

const panes = computed<DiffPane[]>(() => {
  const split = hasBoth.value && mode.value === "split";
  const origPath = props.originalPath ?? props.path;
  const list: DiffPane[] = [];
  if (props.originalSrc && (split || mode.value === "original" || !props.modifiedSrc)) {
    list.push({
      side: "original",
      badge: "Было",
      cls: "removed",
      head:
        props.originalPath && props.originalPath !== props.path
          ? `${props.originalLabel} · ${props.originalPath}`
          : props.originalLabel,
      src: props.originalSrc,
      alt: `${origPath} (${props.originalLabel})`,
      label: `Было: ${props.originalLabel}`,
      size: formatByteSize(props.originalSize),
      id: `${origPath}:${props.originalLabel}:${split ? "original" : "single-original"}`,
    });
  }
  if (props.modifiedSrc && (split || mode.value === "modified" || !props.originalSrc)) {
    list.push({
      side: "modified",
      badge: "Стало",
      cls: "added",
      head: props.modifiedLabel,
      src: props.modifiedSrc,
      alt: `${props.path} (${props.modifiedLabel})`,
      label: `Стало: ${props.modifiedLabel}`,
      size: formatByteSize(props.modifiedSize),
      id: `${props.path}:${props.modifiedLabel}:${split ? "modified" : "single-modified"}`,
    });
  }
  return list;
});
</script>

<template>
  <UiPanel as="div" class="image-diff">
    <div class="bar">
      <div v-if="hasBoth" class="modes" role="group" aria-label="Режим сравнения изображений">
        <UiButton
          v-for="item in modes"
          :key="item.id"
          size="sm"
          :appearance="mode === item.id ? 'solid' : 'quiet'"
          :aria-pressed="mode === item.id"
          @click="mode = item.id"
        >
          {{ item.text }}
        </UiButton>
      </div>
      <span v-else class="grow">{{ singleNotice }}</span>
      <span v-if="sizeSummary" class="mono size">{{ sizeSummary }}</span>
    </div>

    <div class="panes" :class="{ split: panes.length > 1 }">
      <div v-for="pane in panes" :key="pane.side" class="pane">
        <div v-if="panes.length > 1" class="bar">
          <span class="badge mono" :class="pane.cls">{{ pane.badge }}</span>
          <span class="grow mono u-truncate">{{ pane.head }}</span>
          <span v-if="pane.size" class="mono size">{{ pane.size }}</span>
        </div>
        <ImageViewport :src="pane.src" :alt="pane.alt" :label="pane.label" :identity="pane.id" />
      </div>
    </div>
  </UiPanel>
</template>

<style scoped>
.image-diff {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
}
.bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
  padding: var(--sp-1) var(--sp-3);
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-2xs);
  color: var(--muted);
}
.modes {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
}
.grow {
  flex: 1;
  min-width: 0;
}
.mono {
  font-family: var(--mono);
}
.size {
  margin-left: auto;
  flex-shrink: 0;
  color: var(--faint);
}
.panes {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1fr;
  grid-template-rows: minmax(0, 1fr);
}
.panes.split {
  grid-template-columns: 1fr 1fr;
}
.pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.panes.split .pane + .pane {
  border-left: 1px solid var(--line);
}
.badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: var(--r-sm);
}
.badge.removed {
  color: var(--err);
  background: color-mix(in srgb, var(--err) 14%, transparent);
}
.badge.added {
  color: var(--run);
  background: color-mix(in srgb, var(--run) 14%, transparent);
}
@media (max-width: 720px) {
  .panes.split {
    grid-template-columns: 1fr;
    grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
  }
  .panes.split .pane + .pane {
    border-left: 0;
    border-top: 1px solid var(--line);
  }
}
</style>
