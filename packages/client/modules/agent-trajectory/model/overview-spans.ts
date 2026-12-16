import { computed, onBeforeUnmount, watch, type ComputedRef, type Ref } from "vue";
import { drawDenseTrackCanvas } from "./canvas.ts";
import { formatDuration } from "./labels.ts";
import { decimateBoundaries, queryTimelineSpans, type TimelineIndex } from "./index-query.ts";
import type { TrajectoryRecord } from "./types.ts";
import type { TrajectoryTimeRange } from "./timeline.ts";
import { projectDomSpans } from "./viewport.ts";
import type { TrajectoryOverviewProps } from "./overview-types.ts";

/** Visible spans, dense canvas drawing, selection and range overlays of the overview. */
export function useTrajectorySpans(options: {
  props: TrajectoryOverviewProps;
  draft: Ref<TrajectoryTimeRange | null>;
  hovered: Ref<string | null>;
  cursor: Ref<{ fraction: number; time: number; x: number } | null>;
  activeView: ComputedRef<TrajectoryTimeRange>;
  viewDuration: ComputedRef<number>;
  trackWidth: Ref<number>;
  timelineIndex: ComputedRef<TimelineIndex>;
  denseCanvas: Ref<HTMLCanvasElement | undefined>;
  denseMode: ComputedRef<boolean>;
  effectivePlotHeight: ComputedRef<number>;
  laneHeight: ComputedRef<number>;
}) {
  const { props, draft, hovered, cursor, activeView, viewDuration, trackWidth, timelineIndex } =
    options;
  let canvasFrame = 0;
  onBeforeUnmount(() => {
    if (canvasFrame) cancelAnimationFrame(canvasFrame);
  });

  const activeRange = computed(() => draft.value ?? props.range);

  const rangeStyle = computed(() => {
    const range = activeRange.value;
    if (!range || range.end < activeView.value.start || range.start > activeView.value.end)
      return undefined;
    const start = Math.max(activeView.value.start, Math.min(activeView.value.end, range.start));
    const end = Math.max(activeView.value.start, Math.min(activeView.value.end, range.end));
    return {
      left: `${((start - activeView.value.start) / viewDuration.value) * 100}%`,
      width: `${Math.max(0.4, ((end - start) / viewDuration.value) * 100)}%`,
    };
  });

  const visibleBoundaries = computed(() =>
    decimateBoundaries(props.model.boundaries, activeView.value, trackWidth.value, 36),
  );

  const visibleDomSpans = computed(() =>
    options.denseMode.value
      ? []
      : projectDomSpans(
          queryTimelineSpans(timelineIndex.value, activeView.value),
          activeView.value,
          trackWidth.value,
          options.laneHeight.value,
        ),
  );

  function scheduleDenseDraw() {
    if (!options.denseMode.value || !options.denseCanvas.value) return;
    if (canvasFrame) cancelAnimationFrame(canvasFrame);
    canvasFrame = requestAnimationFrame(() => {
      canvasFrame = 0;
      const el = options.denseCanvas.value;
      if (!el || !options.denseMode.value) return;
      drawDenseTrackCanvas(el, {
        spans: queryTimelineSpans(timelineIndex.value, activeView.value),
        view: activeView.value,
        cssWidth: trackWidth.value,
        cssHeight: options.effectivePlotHeight.value,
        laneHeight: options.laneHeight.value,
        selectedId: props.selectedId,
        hoveredId: hovered.value,
        focusIds: props.focusIds,
      });
    });
  }

  watch(
    [
      options.denseMode,
      options.denseCanvas,
      timelineIndex,
      activeView,
      trackWidth,
      options.effectivePlotHeight,
      () => props.selectedId,
      hovered,
      () => props.focusIds,
    ],
    scheduleDenseDraw,
    { immediate: true },
  );

  const hoveredSpan = computed(() =>
    hovered.value ? timelineIndex.value.byId.get(hovered.value) : undefined,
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
    const matches = queryTimelineSpans(timelineIndex.value, range);
    return new Set(matches.map((span) => span.record.id));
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

  return {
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
  };
}
