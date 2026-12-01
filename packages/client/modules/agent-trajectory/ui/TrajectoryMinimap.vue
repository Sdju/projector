<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watchEffect } from "vue";
import { drawMinimapCanvas } from "../model/canvas.ts";
import type { TrajectorySpan, TrajectoryTimeRange } from "../model/timeline.ts";
import { clampViewport, panViewport } from "../model/viewport.ts";

const props = defineProps<{
  spans: readonly TrajectorySpan[];
  fullBounds: TrajectoryTimeRange;
  activeView: TrajectoryTimeRange;
  activeRange: TrajectoryTimeRange | null;
  minSpan: number;
}>();

const emit = defineEmits<{
  viewport: [next: TrajectoryTimeRange | null];
}>();

const minimap = ref<HTMLElement>();
const canvas = ref<HTMLCanvasElement>();
const minimapWidth = ref(300);

interface MinimapDrag {
  kind: "move" | "start" | "end";
  pointerId: number;
  startClientX: number;
  initialView: TrajectoryTimeRange;
}

let drag: MinimapDrag | null = null;
let resizeObserver: ResizeObserver | undefined;

onMounted(() => {
  const element = minimap.value;
  if (!element) return;
  minimapWidth.value = Math.max(1, element.clientWidth);
  resizeObserver = new ResizeObserver((entries) => {
    const width = entries[0]?.contentRect.width;
    if (width && width > 0) minimapWidth.value = width;
  });
  resizeObserver.observe(element);
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
});

watchEffect(() => {
  const el = canvas.value;
  if (!el) return;
  drawMinimapCanvas(el, props.spans, props.fullBounds, minimapWidth.value, 20);
});

const fullDuration = computed(() => Math.max(1e-6, props.fullBounds.end - props.fullBounds.start));
const viewDuration = computed(() => Math.max(1e-6, props.activeView.end - props.activeView.start));

function fullFractionOf(time: number): number {
  return (time - props.fullBounds.start) / fullDuration.value;
}

function fractionIn(element: HTMLElement, clientX: number): number {
  const bounds = element.getBoundingClientRect();
  return Math.min(1, Math.max(0, (clientX - bounds.left) / Math.max(1, bounds.width)));
}

const thumbStyle = computed(() => {
  const left = fullFractionOf(props.activeView.start) * 100;
  const width = Math.max(2, (viewDuration.value / fullDuration.value) * 100);
  return { left: `${left}%`, width: `${width}%` };
});

const rangeStyle = computed(() => {
  const range = props.activeRange;
  if (!range) return undefined;
  const left = Math.max(0, fullFractionOf(range.start)) * 100;
  const right = Math.min(1, fullFractionOf(range.end)) * 100;
  return { left: `${left}%`, width: `${Math.max(0.6, right - left)}%` };
});

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0) return;
  const element = minimap.value;
  if (!element) return;
  event.preventDefault();
  const target = event.target instanceof HTMLElement ? event.target : null;
  const edge = target?.closest<HTMLElement>("[data-minimap-edge]")?.dataset.minimapEdge;
  const insideThumb = target?.closest("[data-minimap-thumb]") !== null;

  if (edge === "start" || edge === "end") {
    drag = {
      kind: edge,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      initialView: { ...props.activeView },
    };
  } else if (insideThumb) {
    drag = {
      kind: "move",
      pointerId: event.pointerId,
      startClientX: event.clientX,
      initialView: { ...props.activeView },
    };
  } else {
    const clickTime =
      props.fullBounds.start + fractionIn(element, event.clientX) * fullDuration.value;
    const half = viewDuration.value / 2;
    const centered = clampViewport(
      { start: clickTime - half, end: clickTime + half },
      props.fullBounds,
      props.minSpan,
    );
    emit("viewport", centered);
    drag = {
      kind: "move",
      pointerId: event.pointerId,
      startClientX: event.clientX,
      initialView: centered,
    };
  }
  element.setPointerCapture(event.pointerId);
}

function onPointerMove(event: PointerEvent) {
  if (!drag || drag.pointerId !== event.pointerId || !minimap.value) return;
  const width = Math.max(1, minimap.value.clientWidth);
  const deltaTime = ((event.clientX - drag.startClientX) / width) * fullDuration.value;
  if (drag.kind === "move") {
    emit("viewport", panViewport(drag.initialView, props.fullBounds, deltaTime));
    return;
  }
  if (drag.kind === "start") {
    const nextStart = Math.min(
      drag.initialView.end - props.minSpan,
      Math.max(props.fullBounds.start, drag.initialView.start + deltaTime),
    );
    emit("viewport", { start: nextStart, end: drag.initialView.end });
    return;
  }
  const nextEnd = Math.max(
    drag.initialView.start + props.minSpan,
    Math.min(props.fullBounds.end, drag.initialView.end + deltaTime),
  );
  emit("viewport", { start: drag.initialView.start, end: nextEnd });
}

function onPointerUp(event: PointerEvent) {
  if (!drag || drag.pointerId !== event.pointerId) return;
  drag = null;
}

function onPointerCancel() {
  drag = null;
}
</script>

<template>
  <div class="minimap-row">
    <div class="minimap-label" aria-hidden="true">Обзор</div>
    <div
      ref="minimap"
      class="minimap"
      role="group"
      aria-label="Навигатор видимого окна таймлайна"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @dblclick="emit('viewport', null)"
    >
      <canvas ref="canvas" class="minimap-canvas" aria-hidden="true" />
      <div v-if="rangeStyle" class="mini-range" :style="rangeStyle" />
      <div class="minimap-thumb" data-minimap-thumb :style="thumbStyle">
        <span class="minimap-edge left" data-minimap-edge="start" />
        <span class="minimap-edge right" data-minimap-edge="end" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.minimap-row {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  height: 20px;
  border-top: 1px solid var(--line);
  background: color-mix(in srgb, var(--bg) 50%, var(--bg-2));
}
.minimap-label {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding-right: 6px;
  border-right: 1px solid var(--line);
  color: var(--faint);
  font-size: 9px;
  user-select: none;
}
.minimap {
  position: relative;
  overflow: hidden;
  cursor: pointer;
  touch-action: none;
  user-select: none;
}
.minimap-canvas {
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.mini-range {
  position: absolute;
  top: 0;
  bottom: 0;
  background: color-mix(in srgb, var(--info) 20%, transparent);
  pointer-events: none;
}
.minimap-thumb {
  position: absolute;
  top: 1px;
  bottom: 1px;
  border: 1px solid var(--info);
  border-radius: 2px;
  background: color-mix(in srgb, var(--info) 16%, transparent);
  cursor: grab;
}
.minimap-thumb:active {
  cursor: grabbing;
}
.minimap-edge {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 6px;
  cursor: ew-resize;
}
.minimap-edge.left {
  left: -3px;
}
.minimap-edge.right {
  right: -3px;
}
@container (max-width: 420px) {
  .minimap-row {
    grid-template-columns: 48px minmax(0, 1fr);
  }
}
</style>
