<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { formatClock, formatDuration, kindLabel, statusLabel } from "../model/labels.ts";
import type { TrajectoryData, TrajectoryRecord } from "../model/types.ts";
import type {
  TrajectoryScale,
  TrajectorySpan,
  TrajectoryTimeRange,
  TrajectoryTimeline,
} from "../model/timeline.ts";
import {
  clampViewport,
  computeRulerTicks,
  fitViewport,
  formatZoomLevel,
  layoutLaneSpans,
  minViewportSpan,
  panViewport,
  viewportZoomLevel,
  zoomViewport,
} from "../model/viewport.ts";
import TrajectoryMinimap from "./TrajectoryMinimap.vue";
import TrajectoryRuler from "./TrajectoryRuler.vue";

const props = withDefaults(
  defineProps<{
    data: TrajectoryData;
    model: TrajectoryTimeline;
    scale: TrajectoryScale;
    range: TrajectoryTimeRange | null;
    selectedId: string | null;
    focusIds: ReadonlySet<string> | null;
    plotHeight?: number;
  }>(),
  { plotHeight: 96 },
);
const emit = defineEmits<{
  select: [id: string];
  range: [range: TrajectoryTimeRange | null];
}>();

const track = ref<HTMLElement>();
const trackWidth = ref(600);
const viewport = ref<TrajectoryTimeRange | null>(null);
const draft = ref<TrajectoryTimeRange | null>(null);
const hovered = ref<string | null>(null);
const cursor = ref<{ fraction: number; time: number; x: number } | null>(null);
const spacePressed = ref(false);
const interactionMode = ref<"idle" | "select" | "pan" | "edge">("idle");

const MINIMUM_DRAG_PX = 3;
const laneLabels = ["Ввод", "Модель", "Инструменты"] as const;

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

const fullBounds = computed<TrajectoryTimeRange>(() => ({
  start: props.model.start,
  end: Math.max(props.model.start + 1e-6, props.model.end),
}));
const minSpan = computed(() => minViewportSpan(fullBounds.value, props.scale));

const activeView = computed<TrajectoryTimeRange>(() =>
  viewport.value
    ? clampViewport(viewport.value, fullBounds.value, minSpan.value)
    : fullBounds.value,
);
const viewDuration = computed(() => Math.max(1e-6, activeView.value.end - activeView.value.start));
const zoom = computed(() => viewportZoomLevel(activeView.value, fullBounds.value));
const isZoomed = computed(() => zoom.value > 1.005);
const zoomLabel = computed(() => formatZoomLevel(zoom.value));

watch(
  () => [props.model.start, props.model.end, props.scale] as const,
  () => {
    viewport.value = null;
    draft.value = null;
  },
);

function setViewport(next: TrajectoryTimeRange | null) {
  if (!next) {
    viewport.value = null;
    return;
  }
  const clamped = clampViewport(next, fullBounds.value, minSpan.value);
  viewport.value = viewportZoomLevel(clamped, fullBounds.value) <= 1.005 ? null : clamped;
}

function resetZoom() {
  viewport.value = null;
}

function zoomBy(factor: number, anchorFraction = 0.5) {
  setViewport(
    zoomViewport(activeView.value, fullBounds.value, factor, anchorFraction, minSpan.value),
  );
}

function panByFraction(fractionDelta: number) {
  if (!isZoomed.value) return;
  setViewport(panViewport(activeView.value, fullBounds.value, fractionDelta * viewDuration.value));
}

function zoomToRange(target: TrajectoryTimeRange) {
  setViewport(fitViewport(target, fullBounds.value, minSpan.value, 0.08));
}

const ticks = computed(() =>
  computeRulerTicks(activeView.value, fullBounds.value, props.scale, trackWidth.value),
);

const laneLayout = computed(() => layoutLaneSpans(props.model.spans));
const effectivePlotHeight = computed(() => Math.max(60, Math.round(props.plotHeight)));
const laneHeight = computed(() => Math.max(18, (effectivePlotHeight.value - 8) / 3));

function laneTop(index: number): number {
  return 4 + index * laneHeight.value;
}

function fractionIn(element: HTMLElement | undefined, clientX: number): number {
  if (!element) return 0;
  const bounds = element.getBoundingClientRect();
  return Math.min(1, Math.max(0, (clientX - bounds.left) / Math.max(1, bounds.width)));
}

function timeAtViewFraction(fraction: number): number {
  return activeView.value.start + fraction * viewDuration.value;
}

function viewFractionOf(time: number): number {
  return (time - activeView.value.start) / viewDuration.value;
}

function recordAt(event: Event): string | null {
  const target = event.target instanceof HTMLElement ? event.target : null;
  return target?.closest<HTMLElement>("[data-record-id]")?.dataset.recordId ?? null;
}

function ordered(left: number, right: number): TrajectoryTimeRange {
  return left <= right ? { start: left, end: right } : { start: right, end: left };
}

interface TrackDrag {
  kind: "select" | "pan" | "edge";
  pointerId: number;
  startClientX: number;
  anchorTime: number;
  initialView: TrajectoryTimeRange;
  fixedEdgeTime?: number;
  recordId: string | null;
}

let trackDrag: TrackDrag | null = null;

function updateCursor(event: PointerEvent) {
  const element = track.value;
  if (!element) return;
  const bounds = element.getBoundingClientRect();
  const x = Math.min(bounds.width, Math.max(0, event.clientX - bounds.left));
  const fraction = x / Math.max(1, bounds.width);
  cursor.value = { fraction, time: timeAtViewFraction(fraction), x };
}

function onWheel(event: WheelEvent) {
  if (!props.model.spans.length) return;
  event.preventDefault();
  const horizontal =
    event.shiftKey || (Math.abs(event.deltaX) > Math.abs(event.deltaY) && event.deltaX !== 0);
  if (horizontal) {
    if (!isZoomed.value) return;
    const deltaPx = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    const deltaTime = (deltaPx / Math.max(1, trackWidth.value)) * viewDuration.value;
    setViewport(panViewport(activeView.value, fullBounds.value, deltaTime));
    return;
  }
  const anchor = fractionIn(track.value, event.clientX);
  const sensitivity = event.ctrlKey || event.metaKey ? 0.008 : 0.0028;
  const factor = Math.min(2, Math.max(0.5, Math.exp(-event.deltaY * sensitivity)));
  zoomBy(factor, anchor);
}

function onTrackPointerDown(event: PointerEvent) {
  const element = event.currentTarget;
  if (!(element instanceof HTMLElement)) return;
  updateCursor(event);

  const isPanGesture =
    event.button === 1 || (event.button === 0 && (spacePressed.value || event.altKey));
  if (isPanGesture) {
    event.preventDefault();
    trackDrag = {
      kind: "pan",
      pointerId: event.pointerId,
      startClientX: event.clientX,
      anchorTime: timeAtViewFraction(fractionIn(track.value, event.clientX)),
      initialView: { ...activeView.value },
      recordId: null,
    };
    interactionMode.value = "pan";
    element.setPointerCapture(event.pointerId);
    return;
  }
  if (event.button !== 0) return;

  const target = event.target instanceof HTMLElement ? event.target : null;
  const edge = target?.closest<HTMLElement>("[data-range-edge]")?.dataset.rangeEdge;
  if ((edge === "start" || edge === "end") && props.range) {
    event.preventDefault();
    trackDrag = {
      kind: "edge",
      pointerId: event.pointerId,
      startClientX: event.clientX,
      anchorTime: edge === "start" ? props.range.start : props.range.end,
      fixedEdgeTime: edge === "start" ? props.range.end : props.range.start,
      initialView: { ...activeView.value },
      recordId: null,
    };
    draft.value = { ...props.range };
    interactionMode.value = "edge";
    element.setPointerCapture(event.pointerId);
    return;
  }

  const anchor = timeAtViewFraction(fractionIn(track.value, event.clientX));
  trackDrag = {
    kind: "select",
    pointerId: event.pointerId,
    startClientX: event.clientX,
    anchorTime: anchor,
    initialView: { ...activeView.value },
    recordId: recordAt(event),
  };
  draft.value = { start: anchor, end: anchor };
  interactionMode.value = "select";
  element.setPointerCapture(event.pointerId);
}

function onTrackPointerMove(event: PointerEvent) {
  updateCursor(event);
  if (!trackDrag || trackDrag.pointerId !== event.pointerId) {
    hovered.value = recordAt(event);
    return;
  }
  if (trackDrag.kind === "pan") {
    const deltaPx = event.clientX - trackDrag.startClientX;
    const span = trackDrag.initialView.end - trackDrag.initialView.start;
    const deltaTime = -(deltaPx / Math.max(1, trackWidth.value)) * span;
    setViewport(panViewport(trackDrag.initialView, fullBounds.value, deltaTime));
    return;
  }
  const current = timeAtViewFraction(fractionIn(track.value, event.clientX));
  if (trackDrag.kind === "edge" && trackDrag.fixedEdgeTime !== undefined) {
    draft.value = ordered(trackDrag.fixedEdgeTime, current);
    return;
  }
  draft.value = ordered(trackDrag.anchorTime, current);
}

function onTrackPointerUp(event: PointerEvent) {
  const current = trackDrag;
  if (!current || current.pointerId !== event.pointerId) return;
  trackDrag = null;
  interactionMode.value = "idle";
  const moved = Math.abs(event.clientX - current.startClientX) >= MINIMUM_DRAG_PX;
  const committedDraft = draft.value;
  draft.value = null;

  if (current.kind === "pan") return;
  if (current.kind === "edge") {
    if (committedDraft && committedDraft.end - committedDraft.start > 0)
      emit("range", committedDraft);
    return;
  }
  if (!moved) {
    if (current.recordId) emit("select", current.recordId);
    else if (props.range !== null) emit("range", null);
    return;
  }
  const point = timeAtViewFraction(fractionIn(track.value, event.clientX));
  const nextRange = ordered(current.anchorTime, point);
  emit("range", nextRange.end - nextRange.start > 0 ? nextRange : null);
}

function onTrackPointerCancel() {
  trackDrag = null;
  draft.value = null;
  interactionMode.value = "idle";
}

function onTrackPointerLeave() {
  if (!trackDrag) {
    hovered.value = null;
    cursor.value = null;
  }
}

function onTrackDblClick(event: MouseEvent) {
  const id = recordAt(event);
  if (id) {
    const span = props.model.spans.find((item) => item.record.id === id);
    if (span) {
      emit("select", id);
      zoomToRange({ start: span.start, end: span.end });
      return;
    }
  }
  if (props.range !== null) emit("range", null);
  else resetZoom();
}

function onTurnChipClick(turn: number) {
  const turnSpans = props.model.spans.filter((span) => span.record.turn === turn);
  const first = turnSpans[0];
  if (!first) return;
  emit("select", first.record.id);
  if (isZoomed.value) {
    zoomToRange({
      start: Math.min(...turnSpans.map((span) => span.start)),
      end: Math.max(...turnSpans.map((span) => span.end)),
    });
  }
}

function onKeyDown(event: KeyboardEvent) {
  if (event.code === "Space") {
    spacePressed.value = true;
    event.preventDefault();
    return;
  }
  if (event.key === "Escape") {
    if (props.range !== null) {
      event.preventDefault();
      emit("range", null);
    } else if (isZoomed.value) {
      event.preventDefault();
      resetZoom();
    }
    return;
  }
  if (event.key === "+" || event.key === "=") {
    event.preventDefault();
    zoomBy(1.4, cursor.value?.fraction ?? 0.5);
  } else if (event.key === "-" || event.key === "_") {
    event.preventDefault();
    zoomBy(1 / 1.4, cursor.value?.fraction ?? 0.5);
  } else if (event.key === "0") {
    event.preventDefault();
    resetZoom();
  } else if (event.key === "ArrowLeft" && isZoomed.value) {
    event.preventDefault();
    panByFraction(-0.18);
  } else if (event.key === "ArrowRight" && isZoomed.value) {
    event.preventDefault();
    panByFraction(0.18);
  }
}

const activeRange = computed(() => draft.value ?? props.range);

const rangeStyle = computed(() => {
  const range = activeRange.value;
  if (!range || range.end < activeView.value.start || range.start > activeView.value.end)
    return undefined;
  const start = Math.max(activeView.value.start, Math.min(activeView.value.end, range.start));
  const end = Math.max(activeView.value.start, Math.min(activeView.value.end, range.end));
  return {
    left: `${viewFractionOf(start) * 100}%`,
    width: `${Math.max(0.4, ((end - start) / viewDuration.value) * 100)}%`,
  };
});

const visibleBoundaries = computed(() =>
  props.model.boundaries
    .map((boundary) => ({ ...boundary, fraction: viewFractionOf(boundary.time) }))
    .filter((boundary) => boundary.fraction >= -0.01 && boundary.fraction <= 1.01),
);

const visibleSpans = computed(() => {
  const view = activeView.value;
  const duration = viewDuration.value;
  const layout = laneLayout.value;
  const laneH = laneHeight.value;
  const width = trackWidth.value;

  return props.model.spans.flatMap((span) => {
    if (span.end < view.start || span.start > view.end) return [];
    const clampedStart = Math.max(view.start, span.start);
    const clampedEnd = Math.min(view.end, span.end);
    const leftPct = ((clampedStart - view.start) / duration) * 100;
    const widthPct = Math.max(0, ((clampedEnd - clampedStart) / duration) * 100);
    const widthPx = (widthPct / 100) * width;

    const info = layout.get(span.record.id) ?? { subRow: 0, laneRows: 1 };
    const maxVisibleRows = Math.max(1, Math.min(info.laneRows, Math.floor((laneH - 2) / 6)));
    const row = info.subRow % maxVisibleRows;
    const gap = maxVisibleRows > 1 ? 2 : 0;
    const heightPx = Math.max(
      5,
      Math.min(22, Math.floor((laneH - 4 - gap * (maxVisibleRows - 1)) / maxVisibleRows)),
    );
    const totalHeight = heightPx * maxVisibleRows + gap * (maxVisibleRows - 1);
    const topPx = Math.round(
      laneTop(span.lane) +
        Math.max(0, Math.floor((laneH - totalHeight) / 2)) +
        row * (heightPx + gap),
    );
    return [
      { span, leftPct, widthPct, topPx, heightPx, showLabel: widthPx >= 46 && heightPx >= 13 },
    ];
  });
});

function spanTitle(span: TrajectorySpan): string {
  const record = span.record;
  const lines = [`${kindLabel(record.kind)} · ${record.title}`];
  const clock = formatClock(record.startedAt);
  if (clock) lines.push(clock);
  if (record.durationMs) lines.push(formatDuration(record.durationMs));
  if (record.timing?.ttftMs !== undefined)
    lines.push(`TTFT: ${formatDuration(record.timing.ttftMs)}`);
  if (record.timing?.decodingMs !== undefined)
    lines.push(`генерация: ${formatDuration(record.timing.decodingMs)}`);
  if (record.status && record.status !== "done") lines.push(statusLabel(record.status));
  return lines.filter(Boolean).join("\n");
}

const hoveredSpan = computed(() =>
  hovered.value ? props.model.spans.find((item) => item.record.id === hovered.value) : undefined,
);
const tooltipStyle = computed(() => {
  if (!cursor.value || !hoveredSpan.value) return undefined;
  return cursor.value.x > trackWidth.value * 0.62
    ? { right: `${Math.max(6, trackWidth.value - cursor.value.x + 10)}px` }
    : { left: `${Math.max(6, cursor.value.x + 10)}px` };
});

const rangeIds = computed(() => {
  const range = activeRange.value;
  if (!range) return null;
  return new Set(
    props.model.spans
      .filter((span) => span.start <= range.end && span.end >= range.start)
      .map((span) => span.record.id),
  );
});

const rangeSummary = computed(() => {
  const range = activeRange.value;
  if (!range) return "";
  const count = rangeIds.value?.size ?? 0;
  return props.scale === "duration"
    ? `${count} зап. · ${formatDuration(Math.max(0, range.end - range.start))}`
    : `${count} зап.`;
});

const isSelected = (record: TrajectoryRecord) => props.selectedId === record.id;
const isFocused = (record: TrajectoryRecord) =>
  props.focusIds === null || props.focusIds.has(record.id);
const isInsideRange = (record: TrajectoryRecord) => rangeIds.value?.has(record.id) ?? false;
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
        <span
          v-for="item in visibleSpans"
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
          :title="spanTitle(item.span)"
          aria-hidden="true"
        >
          <span v-if="item.showLabel" class="span-label">{{ item.span.record.title }}</span>
        </span>
        <div
          v-if="hoveredSpan && tooltipStyle && interactionMode === 'idle'"
          class="tooltip"
          :style="tooltipStyle"
          role="tooltip"
        >
          <div class="tooltip-head">
            <span class="tooltip-kind" :data-kind="hoveredSpan.record.kind">
              {{ kindLabel(hoveredSpan.record.kind) }}
            </span>
            <strong class="tooltip-title">{{ hoveredSpan.record.title }}</strong>
          </div>
          <div class="tooltip-meta">
            <span v-if="hoveredSpan.record.durationMs !== undefined">
              {{ formatDuration(hoveredSpan.record.durationMs) }}
            </span>
            <span v-if="hoveredSpan.record.timing?.ttftMs !== undefined">
              TTFT {{ formatDuration(hoveredSpan.record.timing.ttftMs) }}
            </span>
            <span v-if="hoveredSpan.record.startedAt !== undefined">
              {{ formatClock(hoveredSpan.record.startedAt) }}
            </span>
            <span
              v-if="hoveredSpan.record.status && hoveredSpan.record.status !== 'done'"
              :data-status="hoveredSpan.record.status"
            >
              {{ statusLabel(hoveredSpan.record.status) }}
            </span>
          </div>
          <p v-if="hoveredSpan.record.text && hoveredSpan.record.text !== hoveredSpan.record.title">
            {{ hoveredSpan.record.text }}
          </p>
        </div>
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

    <div class="bar">
      <p class="scale-hint">
        {{ scale === "sequence" ? "По порядку" : "По записанному времени; простои сжаты" }}
      </p>
      <div v-if="activeRange" class="range-bar">
        <span class="range-pill">{{ rangeSummary }}</span>
        <button
          v-if="props.range"
          type="button"
          class="bar-btn"
          title="Приблизить выделенный интервал"
          @click="zoomToRange(props.range)"
        >
          Приблизить
        </button>
        <button
          v-if="props.range"
          type="button"
          class="bar-btn icon"
          title="Сбросить интервал (Esc)"
          aria-label="Сбросить интервал"
          @click="emit('range', null)"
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
          @click="zoomBy(1 / 1.5, 0.5)"
        >
          <ProjectorIcon name="minus" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="bar-btn zoom-value"
          :disabled="!isZoomed"
          title="Сбросить масштаб до 100% (0)"
          aria-label="Сбросить масштаб таймлайна"
          @click="resetZoom"
        >
          {{ zoomLabel }}
        </button>
        <button
          type="button"
          class="bar-btn icon"
          :disabled="!model.spans.length"
          title="Приблизить (+)"
          aria-label="Приблизить таймлайн"
          @click="zoomBy(1.5, 0.5)"
        >
          <ProjectorIcon name="plus" aria-hidden="true" />
        </button>
        <button
          v-if="isZoomed"
          type="button"
          class="bar-btn icon"
          title="Показать всю траекторию (0)"
          aria-label="Показать всю траекторию"
          @click="resetZoom"
        >
          <ProjectorIcon name="rotate-ccw" aria-hidden="true" />
        </button>
      </div>
    </div>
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
.tooltip {
  position: absolute;
  top: 6px;
  z-index: 5;
  max-width: min(260px, 75%);
  padding: 5px 8px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--popup-surface-tint, var(--bg));
  backdrop-filter: var(--popup-surface-filter, none);
  box-shadow: var(--shadow-popover, 0 4px 12px rgb(0 0 0 / 0.2));
  color: var(--text);
  font-size: var(--fs-2xs);
  pointer-events: none;
}
.tooltip-head {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.tooltip-kind {
  flex: none;
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--bg-3);
  color: var(--muted);
  font-size: 9px;
}
.tooltip-kind[data-kind="assistant"] {
  color: var(--info);
}
.tooltip-kind[data-kind="tool"],
.tooltip-kind[data-kind="subtool"],
.tooltip-kind[data-kind="task"] {
  color: var(--warn);
}
.tooltip-title {
  overflow: hidden;
  font-size: var(--fs-2xs);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tooltip-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
  color: var(--faint);
  font: 10px var(--mono);
  font-variant-numeric: tabular-nums;
}
.tooltip-meta [data-status="error"] {
  color: var(--err);
}
.tooltip p {
  margin: 3px 0 0;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  color: var(--muted);
  font-size: 10px;
  line-height: 1.3;
}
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
.bar-btn:disabled {
  cursor: default;
  opacity: 0.4;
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
  .bar {
    padding-left: 8px;
  }
  .scale-hint {
    display: none;
  }
}
</style>
