import { computed, ref, watch, type Ref } from "vue";
import type { TrajectoryTimeRange } from "./timeline.ts";
import {
  clampViewport,
  computeRulerTicks,
  fitViewport,
  formatZoomLevel,
  minViewportSpan,
  panViewport,
  viewportZoomLevel,
  zoomViewport,
} from "./viewport.ts";
import type { TrajectoryOverviewProps } from "./overview-types.ts";

/** Zoomable viewport and ruler ticks of the trajectory overview. */
export function useTrajectoryViewport(
  props: TrajectoryOverviewProps,
  trackWidth: Readonly<Ref<number>>,
) {
  const viewport = ref<TrajectoryTimeRange | null>(null);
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
  const viewDuration = computed(() =>
    Math.max(1e-6, activeView.value.end - activeView.value.start),
  );
  const zoom = computed(() => viewportZoomLevel(activeView.value, fullBounds.value));
  const isZoomed = computed(() => zoom.value > 1.005);
  const zoomLabel = computed(() => formatZoomLevel(zoom.value));
  const ticks = computed(() =>
    computeRulerTicks(activeView.value, fullBounds.value, props.scale, trackWidth.value),
  );

  watch(
    () => [props.model.start, props.model.end, props.scale] as const,
    () => {
      viewport.value = null;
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
    setViewport(
      panViewport(activeView.value, fullBounds.value, fractionDelta * viewDuration.value),
    );
  }

  function zoomToRange(target: TrajectoryTimeRange) {
    setViewport(fitViewport(target, fullBounds.value, minSpan.value, 0.08));
  }

  return {
    fullBounds,
    minSpan,
    activeView,
    viewDuration,
    zoom,
    isZoomed,
    zoomLabel,
    ticks,
    setViewport,
    resetZoom,
    zoomBy,
    panByFraction,
    zoomToRange,
  };
}
