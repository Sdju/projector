/**
 * Theme-aware Canvas2D rendering with pixel-column bucketing (LOD) for dense timelines and the
 * minimap. Keeps rendering O(N + width) with zero DOM bloat even for tens of thousands of steps.
 */

import type { TrajectoryRecord } from "./types.ts";
import type { TrajectorySpan, TrajectoryTimeRange } from "./timeline.ts";

export interface TimelinePalette {
  bg: string;
  user: string;
  assistant: string;
  thought: string;
  tool: string;
  task: string;
  other: string;
  error: string;
  info: string;
}

const COLOR_NONE = 0;
const COLOR_OTHER = 1;
const COLOR_THOUGHT = 2;
const COLOR_USER = 3;
const COLOR_TASK = 4;
const COLOR_TOOL = 5;
const COLOR_ASSISTANT = 6;
const COLOR_ERROR = 7;

/** Read active theme CSS variables once per draw pass. */
export function readTimelinePalette(element: HTMLElement): TimelinePalette {
  const styles = getComputedStyle(element);
  const pick = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
  const info = pick("--info", "#3b82f6");
  const warn = pick("--warn", "#f59e0b");
  const muted = pick("--muted", "#94a3b8");
  const run = pick("--run", "#22c55e");
  return {
    bg: pick("--bg", "#111827"),
    user: pick("--text-2", "#cbd5e1"),
    assistant: info,
    thought: muted,
    tool: warn,
    task: warn,
    other: run,
    error: pick("--err", "#ef4444"),
    info,
  };
}

function colorCodeFor(record: TrajectoryRecord): number {
  if (record.status === "error") return COLOR_ERROR;
  switch (record.kind) {
    case "assistant":
      return COLOR_ASSISTANT;
    case "tool":
    case "subtool":
      return COLOR_TOOL;
    case "task":
      return COLOR_TASK;
    case "user":
      return COLOR_USER;
    case "thought":
      return COLOR_THOUGHT;
    default:
      return COLOR_OTHER;
  }
}

function colorForCode(code: number, palette: TimelinePalette): string {
  switch (code) {
    case COLOR_ERROR:
      return palette.error;
    case COLOR_ASSISTANT:
      return palette.assistant;
    case COLOR_TOOL:
      return palette.tool;
    case COLOR_TASK:
      return palette.task;
    case COLOR_USER:
      return palette.user;
    case COLOR_THOUGHT:
      return palette.thought;
    default:
      return palette.other;
  }
}

function syncCanvasSize(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
): CanvasRenderingContext2D | null {
  const width = Math.max(1, Math.floor(cssWidth));
  const height = Math.max(1, Math.floor(cssHeight));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const pixelW = Math.round(width * dpr);
  const pixelH = Math.round(height * dpr);
  if (canvas.width !== pixelW || canvas.height !== pixelH) {
    canvas.width = pixelW;
    canvas.height = pixelH;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

/** Paint pixel-bucketed runs from a 3-lane bucket array onto `ctx`. */
function paintBuckets(
  ctx: CanvasRenderingContext2D,
  buckets: Uint8Array,
  width: number,
  palette: TimelinePalette,
  laneY: (lane: number) => number,
  barHeight: number,
  alpha: number,
) {
  ctx.globalAlpha = alpha;
  for (let lane = 0; lane < 3; lane += 1) {
    const offset = lane * width;
    const y = laneY(lane);
    let x = 0;
    while (x < width) {
      const code = buckets[offset + x]!;
      if (code === COLOR_NONE) {
        x += 1;
        continue;
      }
      let end = x + 1;
      while (end < width && buckets[offset + end] === code) end += 1;
      ctx.fillStyle = colorForCode(code, palette);
      ctx.fillRect(x, y, Math.max(2, end - x), barHeight);
      x = end;
    }
  }
  ctx.globalAlpha = 1;
}

/**
 * Draw the whole timeline into the compact minimap canvas using pixel-column deduplication.
 * Drawn only when `spans` or container width changes.
 */
export function drawMinimapCanvas(
  canvas: HTMLCanvasElement,
  spans: readonly TrajectorySpan[],
  bounds: TrajectoryTimeRange,
  cssWidth: number,
  cssHeight: number,
) {
  const ctx = syncCanvasSize(canvas, cssWidth, cssHeight);
  if (!ctx || spans.length === 0) return;
  const width = Math.max(1, Math.floor(cssWidth));
  const duration = Math.max(1e-6, bounds.end - bounds.start);
  const buckets = new Uint8Array(3 * width);

  for (const span of spans) {
    const code = colorCodeFor(span.record);
    const x1 = Math.max(
      0,
      Math.min(width - 1, Math.floor(((span.start - bounds.start) / duration) * width)),
    );
    const x2 = Math.max(
      x1,
      Math.min(width - 1, Math.floor(((span.end - bounds.start) / duration) * width)),
    );
    const rowOffset = span.lane * width;
    for (let x = x1; x <= x2; x += 1) {
      if (code > buckets[rowOffset + x]!) buckets[rowOffset + x] = code;
    }
  }

  const palette = readTimelinePalette(canvas);
  paintBuckets(ctx, buckets, width, palette, (lane) => 2 + lane * 5, 3, 0.58);
}

export interface DenseTrackDrawOptions {
  spans: readonly TrajectorySpan[];
  view: TrajectoryTimeRange;
  cssWidth: number;
  cssHeight: number;
  laneHeight: number;
  selectedId: string | null;
  hoveredId: string | null;
  focusIds: ReadonlySet<string> | null;
}

/**
 * Draw a dense visible slice (`> DOM_SPAN_LIMIT` spans) onto a single Canvas2D layer with
 * pixel-column bucketing and crisp highlight rings for selected/hovered records.
 */
export function drawDenseTrackCanvas(canvas: HTMLCanvasElement, options: DenseTrackDrawOptions) {
  const ctx = syncCanvasSize(canvas, options.cssWidth, options.cssHeight);
  if (!ctx || options.spans.length === 0) return;

  const width = Math.max(1, Math.floor(options.cssWidth));
  const duration = Math.max(1e-6, options.view.end - options.view.start);
  const focusedBuckets = new Uint8Array(3 * width);
  const dimmedBuckets = options.focusIds ? new Uint8Array(3 * width) : null;
  let selectedSpan: TrajectorySpan | null = null;
  let hoveredSpan: TrajectorySpan | null = null;

  for (const span of options.spans) {
    if (span.record.id === options.selectedId) selectedSpan = span;
    if (span.record.id === options.hoveredId) hoveredSpan = span;

    const clampedStart = Math.max(options.view.start, span.start);
    const clampedEnd = Math.min(options.view.end, span.end);
    const x1 = Math.max(
      0,
      Math.min(width - 1, Math.floor(((clampedStart - options.view.start) / duration) * width)),
    );
    const x2 = Math.max(
      x1,
      Math.min(width - 1, Math.floor(((clampedEnd - options.view.start) / duration) * width)),
    );
    const code = colorCodeFor(span.record);
    const target =
      !options.focusIds || options.focusIds.has(span.record.id) ? focusedBuckets : dimmedBuckets!;
    const rowOffset = span.lane * width;
    for (let x = x1; x <= x2; x += 1) {
      if (code > target[rowOffset + x]!) target[rowOffset + x] = code;
    }
  }

  const palette = readTimelinePalette(canvas);
  const barHeight = Math.max(8, Math.min(22, Math.floor(options.laneHeight - 6)));
  const laneY = (lane: number) =>
    Math.round(4 + lane * options.laneHeight + Math.max(0, (options.laneHeight - barHeight) / 2));

  if (dimmedBuckets) paintBuckets(ctx, dimmedBuckets, width, palette, laneY, barHeight, 0.18);
  paintBuckets(ctx, focusedBuckets, width, palette, laneY, barHeight, 0.9);

  const highlight = (span: TrajectorySpan, stroke: string) => {
    const x1 = Math.max(0, ((span.start - options.view.start) / duration) * width);
    const x2 = Math.min(width, ((span.end - options.view.start) / duration) * width);
    const w = Math.max(3, x2 - x1);
    const y = laneY(span.lane);
    ctx.fillStyle = colorForCode(colorCodeFor(span.record), palette);
    ctx.fillRect(x1, y, w, barHeight);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.strokeRect(x1 - 0.5, y - 0.5, w + 1, barHeight + 1);
  };

  if (hoveredSpan && hoveredSpan !== selectedSpan) highlight(hoveredSpan, palette.user);
  if (selectedSpan) highlight(selectedSpan, palette.info);
}
