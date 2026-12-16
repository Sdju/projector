import { ref, watch, type ComputedRef, type Ref } from "vue";
import { hitTestTimelineSpan, type TimelineIndex } from "./index-query.ts";
import type { TrajectoryTimeRange } from "./timeline.ts";
import { panViewport } from "./viewport.ts";
import type { TrajectoryOverviewEmit, TrajectoryOverviewProps } from "./overview-types.ts";
import type { useTrajectoryViewport } from "./overview-viewport.ts";

const MINIMUM_DRAG_PX = 3;

interface TrackDrag {
  kind: "select" | "pan" | "edge";
  pointerId: number;
  startClientX: number;
  anchorTime: number;
  initialView: TrajectoryTimeRange;
  fixedEdgeTime?: number;
  recordId: string | null;
}

/** Pointer, wheel and keyboard gestures on the overview track. */
export function useTrajectoryTrackInteraction(options: {
  props: TrajectoryOverviewProps;
  emit: TrajectoryOverviewEmit;
  track: Ref<HTMLElement | undefined>;
  trackWidth: Ref<number>;
  timelineIndex: ComputedRef<TimelineIndex>;
  denseMode: ComputedRef<boolean>;
  laneHeight: ComputedRef<number>;
  viewport: ReturnType<typeof useTrajectoryViewport>;
}) {
  const { props, emit, track, trackWidth, timelineIndex, denseMode, laneHeight, viewport } =
    options;
  const { activeView, fullBounds, viewDuration, isZoomed } = viewport;

  const draft = ref<TrajectoryTimeRange | null>(null);
  const hovered = ref<string | null>(null);
  const cursor = ref<{ fraction: number; time: number; x: number } | null>(null);
  const spacePressed = ref(false);
  const interactionMode = ref<"idle" | "select" | "pan" | "edge">("idle");

  function laneAtClientY(clientY: number): 0 | 1 | 2 {
    const element = track.value;
    if (!element) return 0;
    const y = clientY - element.getBoundingClientRect().top - 4;
    const index = Math.floor(y / Math.max(1, laneHeight.value));
    if (index <= 0) return 0;
    if (index >= 2) return 2;
    return 1;
  }

  function fractionIn(element: HTMLElement | undefined, clientX: number): number {
    if (!element) return 0;
    const bounds = element.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - bounds.left) / Math.max(1, bounds.width)));
  }

  function timeAtViewFraction(fraction: number): number {
    return activeView.value.start + fraction * viewDuration.value;
  }

  function recordAt(event: MouseEvent): string | null {
    if (!denseMode.value) {
      const target = event.target instanceof HTMLElement ? event.target : null;
      return target?.closest<HTMLElement>("[data-record-id]")?.dataset.recordId ?? null;
    }
    const time = timeAtViewFraction(fractionIn(track.value, event.clientX));
    const lane = laneAtClientY(event.clientY);
    const tolerance = (4 / Math.max(1, trackWidth.value)) * viewDuration.value;
    return hitTestTimelineSpan(timelineIndex.value, time, lane, tolerance)?.record.id ?? null;
  }

  function ordered(left: number, right: number): TrajectoryTimeRange {
    return left <= right ? { start: left, end: right } : { start: right, end: left };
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
      viewport.setViewport(panViewport(activeView.value, fullBounds.value, deltaTime));
      return;
    }
    const anchor = fractionIn(track.value, event.clientX);
    const sensitivity = event.ctrlKey || event.metaKey ? 0.008 : 0.0028;
    const factor = Math.min(2, Math.max(0.5, Math.exp(-event.deltaY * sensitivity)));
    viewport.zoomBy(factor, anchor);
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
      viewport.setViewport(panViewport(trackDrag.initialView, fullBounds.value, deltaTime));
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
      const span = timelineIndex.value.byId.get(id);
      if (span) {
        emit("select", id);
        viewport.zoomToRange({ start: span.start, end: span.end });
        return;
      }
    }
    if (props.range !== null) emit("range", null);
    else viewport.resetZoom();
  }

  function onTurnChipClick(turn: number) {
    const turnSpans = props.model.spans.filter((span) => span.record.turn === turn);
    const first = turnSpans[0];
    if (!first) return;
    emit("select", first.record.id);
    if (isZoomed.value) {
      viewport.zoomToRange({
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
        viewport.resetZoom();
      }
      return;
    }
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      viewport.zoomBy(1.4, cursor.value?.fraction ?? 0.5);
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      viewport.zoomBy(1 / 1.4, cursor.value?.fraction ?? 0.5);
    } else if (event.key === "0") {
      event.preventDefault();
      viewport.resetZoom();
    } else if (event.key === "ArrowLeft" && isZoomed.value) {
      event.preventDefault();
      viewport.panByFraction(-0.18);
    } else if (event.key === "ArrowRight" && isZoomed.value) {
      event.preventDefault();
      viewport.panByFraction(0.18);
    }
  }

  watch(
    () => [props.model.start, props.model.end, props.scale] as const,
    () => {
      draft.value = null;
    },
  );

  return {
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
  };
}
