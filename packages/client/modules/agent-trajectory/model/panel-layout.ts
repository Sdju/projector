import { computed, onBeforeUnmount, onMounted, ref, type Ref } from "vue";
import { usePointerDrag } from "../../../common/utilities/pointer-drag.ts";

const DEFAULT_OVERVIEW_HEIGHT = 96;
const MIN_OVERVIEW_HEIGHT = 60;
const MAX_OVERVIEW_HEIGHT = 380;
const DEFAULT_INSPECTOR_WIDTH = 340;
const MIN_INSPECTOR_WIDTH = 240;
const DEFAULT_INSPECTOR_HEIGHT = 240;
const MIN_INSPECTOR_HEIGHT = 140;
const STACKED_BREAKPOINT = 860;

/** Resizable overview/inspector geometry of the trajectory panel. */
export function useTrajectoryPanelLayout(elements: {
  panelElement: Ref<HTMLElement | undefined>;
  bodyElement: Ref<HTMLElement | undefined>;
}) {
  const { panelElement, bodyElement } = elements;
  const panelWidth = ref(960);
  const panelHeight = ref(640);
  const overviewHeight = ref(DEFAULT_OVERVIEW_HEIGHT);
  const inspectorWidth = ref(DEFAULT_INSPECTOR_WIDTH);
  const inspectorHeight = ref(DEFAULT_INSPECTOR_HEIGHT);

  let sizeObserver: ResizeObserver | undefined;

  function clampOverviewHeight(height: number): number {
    const max = Math.min(MAX_OVERVIEW_HEIGHT, Math.max(140, Math.round(panelHeight.value * 0.55)));
    return Math.max(MIN_OVERVIEW_HEIGHT, Math.min(max, Math.round(height)));
  }

  function clampInspectorWidth(width: number): number {
    const total = bodyElement.value?.clientWidth || panelWidth.value;
    const max = Math.max(MIN_INSPECTOR_WIDTH, Math.round(total * 0.68));
    return Math.max(MIN_INSPECTOR_WIDTH, Math.min(max, Math.round(width)));
  }

  function clampInspectorHeight(height: number): number {
    const total = bodyElement.value?.clientHeight || Math.max(240, panelHeight.value - 180);
    const max = Math.max(MIN_INSPECTOR_HEIGHT, Math.round(total * 0.72));
    return Math.max(MIN_INSPECTOR_HEIGHT, Math.min(max, Math.round(height)));
  }

  onMounted(() => {
    const element = panelElement.value;
    if (!element) return;
    panelWidth.value = element.clientWidth || 960;
    panelHeight.value = element.clientHeight || 640;
    sizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      if (rect.width > 0) panelWidth.value = rect.width;
      if (rect.height > 0) panelHeight.value = rect.height;
      overviewHeight.value = clampOverviewHeight(overviewHeight.value);
      inspectorWidth.value = clampInspectorWidth(inspectorWidth.value);
      inspectorHeight.value = clampInspectorHeight(inspectorHeight.value);
    });
    sizeObserver.observe(element);
  });

  onBeforeUnmount(() => {
    sizeObserver?.disconnect();
  });

  const stacked = computed(() => panelWidth.value <= STACKED_BREAKPOINT);

  const overviewDrag = usePointerDrag({
    start: (event) => ({ startY: event.clientY, startHeight: overviewHeight.value }),
    move: (event, state) => {
      overviewHeight.value = clampOverviewHeight(
        state.startHeight + (event.clientY - state.startY),
      );
    },
    cursor: () => "row-resize",
  });

  const inspectorDrag = usePointerDrag({
    start: (event) => ({
      startX: event.clientX,
      startY: event.clientY,
      startWidth: inspectorWidth.value,
      startHeight: inspectorHeight.value,
      isStacked: stacked.value,
    }),
    move: (event, state) => {
      if (state.isStacked) {
        inspectorHeight.value = clampInspectorHeight(
          state.startHeight - (event.clientY - state.startY),
        );
      } else {
        inspectorWidth.value = clampInspectorWidth(
          state.startWidth - (event.clientX - state.startX),
        );
      }
    },
    cursor: () => (stacked.value ? "row-resize" : "col-resize"),
  });

  function onOverviewResizeKey(event: KeyboardEvent) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const delta = event.key === "ArrowDown" ? 16 : -16;
    overviewHeight.value = clampOverviewHeight(overviewHeight.value + delta);
  }

  function onInspectorResizeKey(event: KeyboardEvent) {
    if (stacked.value) {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      const delta = event.key === "ArrowUp" ? 24 : -24;
      inspectorHeight.value = clampInspectorHeight(inspectorHeight.value + delta);
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowLeft" ? 24 : -24;
    inspectorWidth.value = clampInspectorWidth(inspectorWidth.value + delta);
  }

  function resetOverviewHeight() {
    overviewHeight.value = clampOverviewHeight(DEFAULT_OVERVIEW_HEIGHT);
  }

  function resetInspectorSize() {
    if (stacked.value) inspectorHeight.value = clampInspectorHeight(DEFAULT_INSPECTOR_HEIGHT);
    else inspectorWidth.value = clampInspectorWidth(DEFAULT_INSPECTOR_WIDTH);
  }

  const inspectorStyle = computed(() =>
    stacked.value
      ? { height: `${inspectorHeight.value}px` }
      : { width: `${inspectorWidth.value}px` },
  );

  return {
    overviewHeight,
    stacked,
    overviewDrag,
    inspectorDrag,
    onOverviewResizeKey,
    onInspectorResizeKey,
    resetOverviewHeight,
    resetInspectorSize,
    inspectorStyle,
  };
}
