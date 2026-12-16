<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { createTimelineIndex, queryTimelineSpans } from "../model/index-query.ts";
import { formatSpanTitle } from "../model/viewport.ts";
import type { TrajectoryData } from "../model/types.ts";
import type {
  TrajectoryScale,
  TrajectoryTimeRange,
  TrajectoryTimeline,
} from "../model/timeline.ts";
import { useTrajectoryViewport } from "../model/overview-viewport.ts";
import { useTrajectoryTrackInteraction } from "../model/overview-interaction.ts";
import { useTrajectorySpans } from "../model/overview-spans.ts";
import TrajectoryMinimap from "./TrajectoryMinimap.vue";
import TrajectoryOverviewBar from "./TrajectoryOverviewBar.vue";
import TrajectoryRuler from "./TrajectoryRuler.vue";
import TrajectoryTooltip from "./TrajectoryTooltip.vue";

const DOM_SPAN_LIMIT = 300;
const laneLabels = ["Ввод", "Модель", "Инструменты"] as const;

const props = withDefaults(
  defineProps<{
    data: TrajectoryData;
    model: TrajectoryTimeline;
    scale: TrajectoryScale;
    range: TrajectoryTimeRange | null;
    selectedId: string | null;
    focusIds: ReadonlySet<string> | null;
    plotHeight?: number;
    filterByRange?: boolean;
  }>(),
  { plotHeight: 96, filterByRange: false },
);
const emit = defineEmits<{
  select: [id: string];
  range: [range: TrajectoryTimeRange | null];
  toggleFilter: [];
}>();

const track = ref<HTMLElement>();
const denseCanvas = ref<HTMLCanvasElement>();
const trackWidth = ref(600);

let resizeObserver: ResizeObserver | undefined;

onMounted(() => {
  const element = track.value;
  if (!element) return;
  trackWidth.value = Math.max(1, element.clientWidth);
  resizeObserver = new ResizeObserver((entries) => {
    const width = entries[0]?.contentRect.width;
    if (width && width > 0) trackWidth.value = width;
  });
  resizeObserver.observe(element);
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
});

const viewport = useTrajectoryViewport(props, trackWidth);
const {
  fullBounds,
  minSpan,
  activeView,
  viewDuration,
  isZoomed,
  zoomLabel,
  ticks,
  setViewport,
  resetZoom,
  zoomBy,
  zoomToRange,
} = viewport;
const timelineIndex = computed(() => createTimelineIndex(props.model.spans));
const effectivePlotHeight = computed(() => Math.max(60, Math.round(props.plotHeight)));
const laneHeight = computed(() => Math.max(18, (effectivePlotHeight.value - 8) / 3));
const visibleSlice = computed(() => queryTimelineSpans(timelineIndex.value, activeView.value));
const denseMode = computed(() => visibleSlice.value.length > DOM_SPAN_LIMIT);

function laneTop(index: number): number {
  return 4 + index * laneHeight.value;
}

const {
  draft,
  hovered,
  cursor,
  spacePressed,
  interactionMode,
  updateCursor,
  onWheel,
  onTrackPointerDown,
  onTrackPointerMove,
  onTrackPointerUp,
  onTrackPointerCancel,
  onTrackPointerLeave,
  onTrackDblClick,
  onTurnChipClick,
  onKeyDown,
} = useTrajectoryTrackInteraction({
  props,
  emit,
  track,
  trackWidth,
  timelineIndex,
  denseMode,
  laneHeight,
  viewport,
});

const {
  activeRange,
  rangeStyle,
  visibleBoundaries,
  visibleDomSpans,
  hoveredSpan,
  tooltipStyle,
  rangeSummary,
  isSelected,
  isFocused,
  isInsideRange,
} = useTrajectorySpans({
  props,
  draft,
  hovered,
  cursor,
  activeView,
  viewDuration,
  trackWidth,
  timelineIndex,
  denseCanvas,
  denseMode,
  effectivePlotHeight,
  laneHeight,
});
</script>

<template>
  <section class="overview" aria-label="Обзор траектории">
    <TrajectoryRuler
      :scale="scale"
      :ticks="ticks"
      :boundaries="visibleBoundaries"
      :full-bounds="fullBounds"
      :active-view="activeView"
      :min-span="minSpan"
      :track-width="trackWidth"
      :cursor="cursor"
      @wheel="onWheel"
      @viewport="setViewport"
      @turn-click="onTurnChipClick"
      @cursor-move="updateCursor"
    />

    <div class="plot" :style="{ height: `${effectivePlotHeight}px` }">
      <div class="labels" aria-hidden="true">
        <span
          v-for="(label, index) in laneLabels"
          :key="label"
          :style="{ top: `${laneTop(index)}px`, height: `${laneHeight}px` }"
        >
          {{ label }}
        </span>
      </div>
      <div
        ref="track"
        class="track"
        :class="{ panning: interactionMode === 'pan' || spacePressed, zoomed: isZoomed }"
        :data-render-mode="denseMode ? 'canvas' : 'dom'"
        tabindex="0"
        role="group"
        aria-label="Шкала записей: колесо масштабирует, клик выбирает запись, протяжка задаёт интервал"
        @wheel="onWheel"
        @pointerdown="onTrackPointerDown"
        @pointermove="onTrackPointerMove"
        @pointerup="onTrackPointerUp"
        @pointercancel="onTrackPointerCancel"
        @pointerleave="onTrackPointerLeave"
        @dblclick="onTrackDblClick"
        @keydown="onKeyDown"
        @keyup="if ($event.code === 'Space') spacePressed = false;"
        @blur="spacePressed = false"
      >
        <div
          v-for="(_, index) in laneLabels"
          :key="`lane-bg-${index}`"
          class="lane-band"
          :class="{ alt: index === 1 }"
          :style="{ top: `${laneTop(index)}px`, height: `${laneHeight}px` }"
          aria-hidden="true"
        />
        <div
          v-for="tick in ticks"
          :key="`grid-${tick.value}`"
          class="gridline"
          :style="{ left: `${tick.fraction * 100}%` }"
          aria-hidden="true"
        />
        <div
          v-for="boundary in visibleBoundaries"
          :key="boundary.turn"
          class="boundary"
          :style="{ left: `${boundary.fraction * 100}%` }"
          aria-hidden="true"
        />
        <canvas v-if="denseMode" ref="denseCanvas" class="dense-canvas" aria-hidden="true" />
        <div
          v-if="cursor"
          class="crosshair"
          :style="{ left: `${cursor.fraction * 100}%` }"
          aria-hidden="true"
        />
        <div
          v-if="rangeStyle"
          class="selection"
          :class="{ drafting: draft !== null }"
          :style="rangeStyle"
        >
          <span
            v-if="props.range && draft === null"
            class="selection-handle left"
            data-range-edge="start"
            title="Изменить начало интервала"
          />
          <span
            v-if="props.range && draft === null"
            class="selection-handle right"
            data-range-edge="end"
            title="Изменить конец интервала"
          />
        </div>
        <template v-if="!denseMode">
          <span
            v-for="item in visibleDomSpans"
            :key="item.span.record.id"
            class="span"
            :class="[`kind-${item.span.record.kind}`, { dim: !isFocused(item.span.record) }]"
            :style="{
              left: `${item.leftPct}%`,
              width: `${item.widthPct}%`,
              top: `${item.topPx}px`,
              height: `${item.heightPx}px`,
            }"
            :data-record-id="item.span.record.id"
            :data-selected="
              isSelected(item.span.record) || isInsideRange(item.span.record) || undefined
            "
            :data-error="item.span.record.status === 'error' || undefined"
            :data-hovered="hovered === item.span.record.id || undefined"
            :title="formatSpanTitle(item.span)"
            aria-hidden="true"
          >
            <span v-if="item.showLabel" class="span-label">{{ item.span.record.title }}</span>
          </span>
        </template>
        <TrajectoryTooltip
          v-if="hoveredSpan && tooltipStyle && interactionMode === 'idle'"
          :span="hoveredSpan"
          :style="tooltipStyle"
        />
        <div v-if="!model.spans.length" class="empty">Нет записей для шкалы</div>
      </div>
    </div>

    <TrajectoryMinimap
      v-if="isZoomed"
      :spans="model.spans"
      :full-bounds="fullBounds"
      :active-view="activeView"
      :active-range="activeRange"
      :min-span="minSpan"
      @viewport="setViewport"
    />

    <TrajectoryOverviewBar
      :scale="scale"
      :has-spans="model.spans.length > 0"
      :is-zoomed="isZoomed"
      :zoom-label="zoomLabel"
      :active-range="activeRange"
      :committed-range="range"
      :range-summary="rangeSummary"
      :filter-by-range="filterByRange"
      @zoom-in="zoomBy(1.5, 0.5)"
      @zoom-out="zoomBy(1 / 1.5, 0.5)"
      @reset-zoom="resetZoom"
      @zoom-to-range="zoomToRange"
      @clear-range="emit('range', null)"
      @toggle-filter="emit('toggleFilter')"
    />
  </section>
</template>

<style scoped>
.overview {
  flex: none;
  border-bottom: 1px solid var(--line);
  background: var(--bg-2);
}
.plot {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  background: var(--bg-2);
}
.labels {
  position: relative;
  border-right: 1px solid var(--line);
  color: var(--faint);
  font-size: 10px;
  line-height: 1;
  user-select: none;
}
.labels span {
  position: absolute;
  right: 6px;
  display: flex;
  align-items: center;
  white-space: nowrap;
}
.track {
  position: relative;
  overflow: hidden;
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}
.track.panning {
  cursor: grab;
}
.track.panning:active {
  cursor: grabbing;
}
.track:focus-visible {
  outline: 1px solid var(--focus, var(--info));
  outline-offset: -1px;
}
.dense-canvas {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.lane-band {
  position: absolute;
  left: 0;
  right: 0;
  pointer-events: none;
}
.lane-band.alt {
  background: color-mix(in srgb, var(--bg-3) 38%, transparent);
}
.gridline,
.boundary,
.crosshair {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  pointer-events: none;
}
.gridline {
  z-index: 0;
  background: color-mix(in srgb, var(--line) 42%, transparent);
}
.boundary {
  z-index: 0;
  background: color-mix(in srgb, var(--info) 32%, var(--line));
}
.crosshair {
  z-index: 4;
  background: color-mix(in srgb, var(--info) 65%, transparent);
}
.span {
  position: absolute;
  z-index: 1;
  display: flex;
  align-items: center;
  min-width: 3px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--muted);
  opacity: 0.78;
  cursor: pointer;
}
.span-label {
  padding: 0 4px;
  overflow: hidden;
  color: var(--bg);
  font-size: 9px;
  font-weight: 600;
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
}
.span.kind-user {
  background: var(--text-2);
}
.span.kind-assistant {
  background: var(--info);
  opacity: 1;
}
.span.kind-thought {
  background: color-mix(in srgb, var(--info) 55%, var(--muted));
}
.span.kind-tool,
.span.kind-subtool {
  background: var(--warn);
  opacity: 0.92;
}
.span.kind-task {
  background: color-mix(in srgb, var(--warn) 60%, var(--info));
}
.span.kind-note,
.span.kind-judge,
.span.kind-context,
.span.kind-system,
.span.kind-compaction {
  background: color-mix(in srgb, var(--run) 70%, var(--muted));
}
.span[data-error="true"] {
  background: var(--err);
}
.span.dim {
  opacity: 0.16;
}
.span[data-selected="true"] {
  z-index: 3;
  opacity: 1;
  box-shadow:
    0 0 0 1px var(--bg),
    0 0 0 2px var(--info);
}
.span[data-hovered="true"]:not([data-selected="true"]) {
  z-index: 2;
  opacity: 1;
  box-shadow:
    0 0 0 1px var(--bg),
    0 0 0 2px var(--muted);
}
.selection {
  position: absolute;
  z-index: 2;
  top: 0;
  bottom: 0;
  min-width: 2px;
  background: color-mix(in srgb, var(--info) 16%, transparent);
  border-left: 2px solid var(--info);
  border-right: 2px solid var(--info);
  pointer-events: none;
}
.selection.drafting {
  background: color-mix(in srgb, var(--info) 24%, transparent);
}
.selection-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 8px;
  cursor: ew-resize;
  pointer-events: auto;
}
.selection-handle.left {
  left: -5px;
}
.selection-handle.right {
  right: -5px;
}

.empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: var(--faint);
  font-size: var(--fs-2xs);
}
@container (max-width: 420px) {
  .plot {
    grid-template-columns: 48px minmax(0, 1fr);
  }
}
</style>
