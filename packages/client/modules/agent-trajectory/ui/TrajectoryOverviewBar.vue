<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import type { TrajectoryScale, TrajectoryTimeRange } from "../model/timeline.ts";

defineProps<{
  scale: TrajectoryScale;
  hasSpans: boolean;
  isZoomed: boolean;
  zoomLabel: string;
  activeRange: TrajectoryTimeRange | null;
  committedRange: TrajectoryTimeRange | null;
  rangeSummary: string;
  filterByRange: boolean;
}>();

const emit = defineEmits<{
  zoomIn: [];
  zoomOut: [];
  resetZoom: [];
  zoomToRange: [range: TrajectoryTimeRange];
  clearRange: [];
  toggleFilter: [];
}>();
</script>

<template>
  <div class="bar">
    <p class="scale-hint">
      {{ scale === "sequence" ? "По порядку" : "По записанному времени; простои сжаты" }}
    </p>
    <div v-if="activeRange" class="range-bar">
      <span class="range-pill">{{ rangeSummary }}</span>
      <button
        v-if="committedRange"
        type="button"
        class="bar-btn"
        :class="{ active: filterByRange }"
        :aria-pressed="filterByRange"
        title="Скрыть в журнале записи вне выбранного интервала"
        @click="emit('toggleFilter')"
      >
        Только в интервале
      </button>
      <button
        v-if="committedRange"
        type="button"
        class="bar-btn"
        title="Приблизить выделенный интервал"
        @click="emit('zoomToRange', committedRange)"
      >
        Приблизить
      </button>
      <button
        v-if="committedRange"
        type="button"
        class="bar-btn icon"
        title="Сбросить интервал (Esc)"
        aria-label="Сбросить интервал"
        @click="emit('clearRange')"
      >
        <ProjectorIcon name="x" aria-hidden="true" />
      </button>
    </div>
    <div class="zoom-controls" role="group" aria-label="Масштаб таймлайна">
      <button
        type="button"
        class="bar-btn icon"
        :disabled="!isZoomed"
        title="Отдалить (-)"
        aria-label="Отдалить таймлайн"
        @click="emit('zoomOut')"
      >
        <ProjectorIcon name="minus" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="bar-btn zoom-value"
        :disabled="!isZoomed"
        title="Сбросить масштаб до 100% (0)"
        aria-label="Сбросить масштаб таймлайна"
        @click="emit('resetZoom')"
      >
        {{ zoomLabel }}
      </button>
      <button
        type="button"
        class="bar-btn icon"
        :disabled="!hasSpans"
        title="Приблизить (+)"
        aria-label="Приблизить таймлайн"
        @click="emit('zoomIn')"
      >
        <ProjectorIcon name="plus" aria-hidden="true" />
      </button>
      <button
        v-if="isZoomed"
        type="button"
        class="bar-btn icon"
        title="Показать всю траекторию (0)"
        aria-label="Показать всю траекторию"
        @click="emit('resetZoom')"
      >
        <ProjectorIcon name="rotate-ccw" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.bar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 26px;
  padding: 2px 8px 3px 64px;
  border-top: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
}
.scale-hint {
  margin: 0;
  overflow: hidden;
  color: var(--faint);
  font-size: var(--fs-2xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.range-bar {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}
.range-pill {
  padding: 1px 6px;
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--info) 14%, transparent);
  color: var(--info);
  font: 10px var(--mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.zoom-controls {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}
.range-bar + .zoom-controls {
  margin-left: 4px;
}
.bar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: var(--muted);
  font-size: 10px;
  cursor: pointer;
}
.bar-btn.icon {
  width: 20px;
  padding: 0;
}
.bar-btn.icon :deep(svg) {
  width: 12px;
  height: 12px;
}
.bar-btn.zoom-value {
  min-width: 38px;
  font: 10px var(--mono);
  font-variant-numeric: tabular-nums;
}
.bar-btn:hover:not(:disabled) {
  border-color: var(--line);
  background: var(--hover);
  color: var(--text);
}
.bar-btn.active {
  border-color: color-mix(in srgb, var(--info) 55%, var(--line));
  background: color-mix(in srgb, var(--info) 16%, transparent);
  color: var(--info);
}
.bar-btn:disabled {
  cursor: default;
  opacity: 0.4;
}
@container (max-width: 420px) {
  .bar {
    padding-left: 8px;
  }
  .scale-hint {
    display: none;
  }
}
</style>
