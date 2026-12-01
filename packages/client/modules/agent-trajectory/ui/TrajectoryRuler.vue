<script setup lang="ts">
import { computed } from "vue";
import type { TrajectoryScale, TrajectoryTimeRange } from "../model/timeline.ts";
import {
  formatAxisPosition,
  panViewport,
  zoomViewport,
  type TrajectoryTick,
} from "../model/viewport.ts";

export interface VisibleBoundary {
  turn: number;
  time: number;
  fraction: number;
}

const props = defineProps<{
  scale: TrajectoryScale;
  ticks: readonly TrajectoryTick[];
  boundaries: readonly VisibleBoundary[];
  fullBounds: TrajectoryTimeRange;
  activeView: TrajectoryTimeRange;
  minSpan: number;
  trackWidth: number;
  cursor: { fraction: number; time: number } | null;
}>();

const emit = defineEmits<{
  wheel: [event: WheelEvent];
  viewport: [next: TrajectoryTimeRange | null];
  turnClick: [turn: number];
  cursorMove: [event: PointerEvent];
}>();

interface RulerDrag {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  anchorFraction: number;
  initialView: TrajectoryTimeRange;
}

let drag: RulerDrag | null = null;

const cursorReadout = computed(() =>
  props.cursor ? formatAxisPosition(props.cursor.time, props.fullBounds, props.scale) : "",
);

function fractionIn(element: HTMLElement, clientX: number): number {
  const bounds = element.getBoundingClientRect();
  return Math.min(1, Math.max(0, (clientX - bounds.left) / Math.max(1, bounds.width)));
}

/** DAW-style ruler interaction: drag vertically to zoom around cursor, horizontally to pan. */
function onPointerDown(event: PointerEvent) {
  if (event.button !== 0) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (target?.closest("[data-turn-chip]")) return;
  const element = event.currentTarget;
  if (!(element instanceof HTMLElement)) return;
  event.preventDefault();
  drag = {
    pointerId: event.pointerId,
    startClientX: event.clientX,
    startClientY: event.clientY,
    anchorFraction: fractionIn(element, event.clientX),
    initialView: { ...props.activeView },
  };
  element.setPointerCapture(event.pointerId);
}

function onPointerMove(event: PointerEvent) {
  emit("cursorMove", event);
  if (!drag || drag.pointerId !== event.pointerId) return;
  const deltaY = event.clientY - drag.startClientY;
  const deltaX = event.clientX - drag.startClientX;
  const factor = Math.exp(deltaY * 0.012);
  const zoomed = zoomViewport(
    drag.initialView,
    props.fullBounds,
    factor,
    drag.anchorFraction,
    props.minSpan,
  );
  const span = zoomed.end - zoomed.start;
  const deltaTime = -(deltaX / Math.max(1, props.trackWidth)) * span;
  emit("viewport", panViewport(zoomed, props.fullBounds, deltaTime));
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
  <div class="ruler-row">
    <div class="ruler-corner" aria-hidden="true">
      <span>{{ scale === "sequence" ? "Шаг" : "Время" }}</span>
    </div>
    <div
      class="ruler"
      title="Потяните вверх/вниз для масштаба, влево/вправо для сдвига, двойной клик — сброс"
      @wheel="emit('wheel', $event)"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @dblclick="emit('viewport', null)"
    >
      <div
        v-for="tick in ticks"
        :key="`${tick.value}-${tick.label}`"
        class="tick"
        :style="{ left: `${tick.fraction * 100}%` }"
      >
        <span>{{ tick.label }}</span>
      </div>
      <button
        v-for="boundary in boundaries"
        :key="`turn-${boundary.turn}`"
        type="button"
        class="turn-chip"
        data-turn-chip
        :style="{ left: `${boundary.fraction * 100}%` }"
        :title="`Перейти к ходу ${boundary.turn}`"
        @click.stop="emit('turnClick', boundary.turn)"
      >
        Х{{ boundary.turn }}
      </button>
      <div
        v-if="cursor"
        class="cursor-readout"
        :style="{ left: `${cursor.fraction * 100}%` }"
        aria-hidden="true"
      >
        {{ cursorReadout }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.ruler-row {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  height: 22px;
  border-bottom: 1px solid var(--line);
  background: color-mix(in srgb, var(--bg-2) 65%, var(--bg));
}
.ruler-corner {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding-right: 6px;
  border-right: 1px solid var(--line);
  color: var(--faint);
  font-size: 9px;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  user-select: none;
}
.ruler {
  position: relative;
  overflow: hidden;
  cursor: ns-resize;
  touch-action: none;
  user-select: none;
}
.tick {
  position: absolute;
  top: 0;
  bottom: 0;
  border-left: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
  pointer-events: none;
}
.tick span {
  position: absolute;
  top: 3px;
  left: 4px;
  color: var(--faint);
  font: 10px/1 var(--mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.turn-chip {
  position: absolute;
  top: 2px;
  z-index: 2;
  transform: translateX(2px);
  padding: 1px 4px;
  border: 1px solid color-mix(in srgb, var(--info) 35%, var(--line));
  border-radius: 3px;
  background: var(--bg-3);
  color: var(--muted);
  font: 9px/1.2 var(--mono);
  cursor: pointer;
}
.turn-chip:hover {
  border-color: var(--info);
  color: var(--text);
}
.cursor-readout {
  position: absolute;
  top: 1px;
  z-index: 3;
  transform: translateX(-50%);
  padding: 1px 5px;
  border-radius: 3px;
  background: var(--info);
  color: var(--bg);
  font: 10px/1.3 var(--mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}
@container (max-width: 420px) {
  .ruler-row {
    grid-template-columns: 48px minmax(0, 1fr);
  }
}
</style>
