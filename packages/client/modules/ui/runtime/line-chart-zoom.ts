import { computed, ref, watch, type Ref } from "vue";

/** Масштаб, выделение кистью и миникарта интерактивного линейного графика. */
export function useLineChartZoom(options: {
  interactive: () => boolean;
  count: () => number;
  width: () => number;
  padLeft: () => number;
  innerWidth: () => number;
  labelsLength: () => number;
  svgEl: Ref<SVGSVGElement | undefined>;
}) {
  const xFull = (index: number) =>
    options.padLeft() +
    (options.count() <= 1
      ? options.innerWidth() / 2
      : (index / (options.count() - 1)) * options.innerWidth());
  const lo = ref(0);
  const hi = ref(Math.max(1, options.count() - 1));
  const span = computed(() => Math.max(1e-6, hi.value - lo.value));
  const hoverIndex = ref<number | null>(null);
  const resetView = () => {
    lo.value = 0;
    hi.value = Math.max(1, options.count() - 1);
  };
  watch(
    () => options.labelsLength(),
    () => {
      resetView();
      hoverIndex.value = null;
    },
  );

  const x = (index: number) => {
    if (!options.interactive() || options.count() <= 1) return xFull(index);
    return options.padLeft() + ((index - lo.value) / span.value) * options.innerWidth();
  };

  const showMinimap = ref(false);
  const isBrushing = ref(false);
  const brushStart = ref(0);
  const brushEnd = ref(0);
  const miniDragging = ref(false);
  const miniDragStart = ref<{ x: number; lo: number; hi: number } | null>(null);
  const miniH = 44;

  function viewBoxX(
    event: { clientX: number },
    element: SVGSVGElement | null = options.svgEl.value ?? null,
  ): number {
    const rect = element?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return (event.clientX - rect.left) * (options.width() / rect.width);
  }

  function indexFromX(vbX: number): number {
    const ratio = (vbX - options.padLeft()) / (options.innerWidth() || 1);
    const idx = lo.value + ratio * span.value;
    return Math.min(options.count() - 1, Math.max(0, Math.round(idx)));
  }

  function fullIndexFromX(vbX: number): number {
    const ratio = (vbX - options.padLeft()) / (options.innerWidth() || 1);
    return Math.min(options.count() - 1, Math.max(0, Math.round(ratio * (options.count() - 1))));
  }

  function onMove(event: PointerEvent) {
    if (!options.interactive()) return;
    const vbX = viewBoxX(event);
    if (isBrushing.value) {
      brushEnd.value = vbX;
      return;
    }
    hoverIndex.value = indexFromX(vbX);
  }

  function onLeave() {
    if (!isBrushing.value) hoverIndex.value = null;
  }

  function onDown(event: PointerEvent) {
    if (!options.interactive() || options.count() <= 1) return;
    const vbX = viewBoxX(event);
    isBrushing.value = true;
    brushStart.value = vbX;
    brushEnd.value = vbX;
    (event.currentTarget as Element)?.setPointerCapture?.(event.pointerId);
  }

  function onUp() {
    if (!isBrushing.value) return;
    const a = Math.min(brushStart.value, brushEnd.value);
    const b = Math.max(brushStart.value, brushEnd.value);
    if (b - a > 8) {
      const idxA = indexFromX(a);
      const idxB = indexFromX(b);
      const newLo = Math.min(idxA, idxB);
      const newHi = Math.max(idxA, idxB);
      if (newHi - newLo >= 1) {
        lo.value = newLo;
        hi.value = newHi;
      }
    }
    isBrushing.value = false;
  }

  function onCancel() {
    isBrushing.value = false;
    hoverIndex.value = null;
  }

  function onWheel(event: WheelEvent) {
    if (!options.interactive() || options.count() <= 1) return;
    event.preventDefault();
    const vbX = viewBoxX(event);
    const center = indexFromX(vbX);
    const curSpan = span.value;
    const factor = event.deltaY > 0 ? 1.25 : 0.8;
    const newSpan = Math.min(options.count() - 1, Math.max(1, curSpan * factor));
    const ratio = (center - lo.value) / curSpan;
    let newLo = center - ratio * newSpan;
    let newHi = newLo + newSpan;
    if (newLo < 0) {
      newLo = 0;
      newHi = newSpan;
    }
    if (newHi > options.count() - 1) {
      newHi = options.count() - 1;
      newLo = newHi - newSpan;
    }
    lo.value = Math.max(0, newLo);
    hi.value = Math.min(options.count() - 1, Math.max(lo.value + 1e-6, newHi));
  }

  function onMiniDown(event: PointerEvent) {
    if (!options.interactive() || options.count() <= 1) return;
    const svg = event.currentTarget as SVGSVGElement;
    const vbX = viewBoxX(event, svg);
    const rectLeft = xFull(lo.value);
    const rectRight = xFull(hi.value);
    if (vbX >= rectLeft && vbX <= rectRight) {
      miniDragging.value = true;
      miniDragStart.value = { x: vbX, lo: lo.value, hi: hi.value };
      svg.setPointerCapture?.(event.pointerId);
    } else {
      const center = fullIndexFromX(vbX);
      const s = hi.value - lo.value;
      let newLo = center - s / 2;
      let newHi = center + s / 2;
      if (newLo < 0) {
        newLo = 0;
        newHi = s;
      }
      if (newHi > options.count() - 1) {
        newHi = options.count() - 1;
        newLo = newHi - s;
      }
      lo.value = Math.max(0, newLo);
      hi.value = Math.min(options.count() - 1, Math.max(lo.value + 1e-6, newHi));
    }
  }

  function onMiniMove(event: PointerEvent) {
    if (!miniDragging.value || !miniDragStart.value) return;
    const vbX = viewBoxX(event, event.currentTarget as SVGSVGElement);
    const deltaIdx =
      ((vbX - miniDragStart.value.x) / (options.innerWidth() || 1)) * (options.count() - 1);
    const s = miniDragStart.value.hi - miniDragStart.value.lo;
    let newLo = miniDragStart.value.lo + deltaIdx;
    let newHi = newLo + s;
    if (newLo < 0) {
      newLo = 0;
      newHi = s;
    }
    if (newHi > options.count() - 1) {
      newHi = options.count() - 1;
      newLo = newHi - s;
    }
    lo.value = Math.max(0, newLo);
    hi.value = Math.min(options.count() - 1, Math.max(lo.value + 1e-6, newHi));
  }

  function onMiniUp() {
    miniDragging.value = false;
    miniDragStart.value = null;
  }

  return {
    xFull,
    lo,
    hi,
    span,
    hoverIndex,
    resetView,
    x,
    showMinimap,
    isBrushing,
    brushStart,
    brushEnd,
    miniH,
    onMove,
    onLeave,
    onDown,
    onUp,
    onCancel,
    onWheel,
    onMiniDown,
    onMiniMove,
    onMiniUp,
  };
}
