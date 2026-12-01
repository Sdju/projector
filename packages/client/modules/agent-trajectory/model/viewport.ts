/**
 * Pure viewport math for the interactive trajectory timeline:
 * zoom-around-cursor, clamped pan, fit-to-range, adaptive ruler ticks and lane sub-row packing.
 */

import { formatClock, formatDuration, kindLabel, statusLabel } from "./labels.ts";
import type { TrajectoryScale, TrajectorySpan, TrajectoryTimeRange } from "./timeline.ts";

export interface TrajectoryTick {
  value: number;
  fraction: number;
  label: string;
}

export interface LaneSubRowLayout {
  subRow: number;
  laneRows: number;
}

const MAX_ZOOM_FACTOR = 200;
const SEQUENCE_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000];
const DURATION_STEPS_MS = [
  1, 2, 5, 10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 15_000, 30_000, 60_000, 120_000,
  300_000, 600_000, 1_800_000, 3_600_000,
];

function spanOf(range: TrajectoryTimeRange): number {
  return Math.max(0, range.end - range.start);
}

/** Smallest visible window allowed for the active scale and timeline domain. */
export function minViewportSpan(bounds: TrajectoryTimeRange, scale: TrajectoryScale): number {
  const total = Math.max(1e-6, spanOf(bounds));
  const floor = scale === "sequence" ? 0.5 : 10;
  return Math.min(total, Math.max(floor, total / MAX_ZOOM_FACTOR));
}

/** Keep a viewport inside `bounds` while preserving its width whenever possible. */
export function clampViewport(
  view: TrajectoryTimeRange,
  bounds: TrajectoryTimeRange,
  minSpan: number,
): TrajectoryTimeRange {
  const total = Math.max(1e-6, spanOf(bounds));
  const safeMin = Math.min(total, Math.max(1e-6, minSpan));
  const width = Math.min(total, Math.max(safeMin, spanOf(view)));
  if (width >= total - 1e-9) return { start: bounds.start, end: bounds.end };
  const maxStart = bounds.end - width;
  const start = Math.min(maxStart, Math.max(bounds.start, view.start));
  return { start, end: start + width };
}

/**
 * Zoom the viewport by `factor` (`> 1` zooms in, `< 1` zooms out) while keeping the time under
 * `anchorFraction` (`0..1`) stationary on screen.
 */
export function zoomViewport(
  view: TrajectoryTimeRange,
  bounds: TrajectoryTimeRange,
  factor: number,
  anchorFraction: number,
  minSpan: number,
): TrajectoryTimeRange {
  const total = Math.max(1e-6, spanOf(bounds));
  const safeMin = Math.min(total, Math.max(1e-6, minSpan));
  const currentSpan = Math.min(total, Math.max(safeMin, spanOf(view)));
  const clampedFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const nextSpan = Math.min(total, Math.max(safeMin, currentSpan / clampedFactor));
  const anchor = Math.min(1, Math.max(0, anchorFraction));
  const anchorTime = view.start + anchor * currentSpan;
  const nextStart = anchorTime - anchor * nextSpan;
  return clampViewport({ start: nextStart, end: nextStart + nextSpan }, bounds, safeMin);
}

/** Shift the viewport by `deltaTime` without changing its zoom level. */
export function panViewport(
  view: TrajectoryTimeRange,
  bounds: TrajectoryTimeRange,
  deltaTime: number,
): TrajectoryTimeRange {
  const total = Math.max(1e-6, spanOf(bounds));
  const width = Math.min(total, Math.max(1e-6, spanOf(view)));
  if (width >= total - 1e-9) return { start: bounds.start, end: bounds.end };
  const start = Math.min(bounds.end - width, Math.max(bounds.start, view.start + deltaTime));
  return { start, end: start + width };
}

/** Frame `target` inside the viewport with comfortable horizontal breathing room. */
export function fitViewport(
  target: TrajectoryTimeRange,
  bounds: TrajectoryTimeRange,
  minSpan: number,
  paddingFraction = 0.08,
): TrajectoryTimeRange {
  const rawStart = Math.min(target.start, target.end);
  const rawEnd = Math.max(target.start, target.end);
  const rawSpan = rawEnd - rawStart;
  const baseSpan = Math.max(minSpan, rawSpan);
  const pad = baseSpan * Math.max(0, paddingFraction);
  const center = (rawStart + rawEnd) / 2;
  const half = baseSpan / 2 + pad;
  return clampViewport({ start: center - half, end: center + half }, bounds, minSpan);
}

/** Current magnification factor (`1` means full timeline fits). */
export function viewportZoomLevel(view: TrajectoryTimeRange, bounds: TrajectoryTimeRange): number {
  const total = spanOf(bounds);
  const current = spanOf(view);
  if (total <= 0 || current <= 0) return 1;
  const zoom = total / current;
  return zoom < 1.005 ? 1 : zoom;
}

/** Compact Russian zoom badge label: `100%`, `2,5×`, `14×`. */
export function formatZoomLevel(zoom: number): string {
  if (!Number.isFinite(zoom) || zoom < 1.02) return "100%";
  if (zoom < 10) return `${zoom.toFixed(1).replace(".", ",")}×`;
  return `${Math.round(zoom)}×`;
}

/** Human label for a single position on the timeline axis. */
export function formatAxisPosition(
  value: number,
  bounds: TrajectoryTimeRange,
  scale: TrajectoryScale,
): string {
  if (scale === "sequence") {
    const maxStep = Math.max(1, Math.round(bounds.end));
    const step = Math.min(maxStep, Math.max(1, Math.floor(value) + 1));
    return `#${step}`;
  }
  const offset = Math.max(0, value - bounds.start);
  if (offset < 1) return "0";
  return formatDuration(offset);
}

function pickStep(candidates: readonly number[], rawStep: number): number {
  for (const step of candidates) {
    if (step >= rawStep) return step;
  }
  const last = candidates.at(-1) ?? 1;
  return Math.ceil(rawStep / last) * last;
}

/** Adaptive ticks for the visible ruler interval. */
export function computeRulerTicks(
  view: TrajectoryTimeRange,
  bounds: TrajectoryTimeRange,
  scale: TrajectoryScale,
  widthPx: number,
): TrajectoryTick[] {
  const span = spanOf(view);
  if (span <= 0 || widthPx <= 0) return [];
  const targetCount = Math.max(2, Math.min(12, Math.floor(widthPx / 84)));
  const rawStep = span / targetCount;

  if (scale === "sequence") {
    const step = pickStep(SEQUENCE_STEPS, rawStep);
    const first = Math.max(0, Math.ceil(view.start / step) * step);
    const ticks: TrajectoryTick[] = [];
    for (let value = first; value <= view.end + 1e-6; value += step) {
      if (value >= bounds.end) break;
      const fraction = (value - view.start) / span;
      if (fraction < -0.001 || fraction > 1.001) continue;
      ticks.push({
        value,
        fraction: Math.min(1, Math.max(0, fraction)),
        label: `#${Math.round(value) + 1}`,
      });
    }
    return ticks;
  }

  const step = pickStep(DURATION_STEPS_MS, rawStep);
  const startOffset = Math.max(0, view.start - bounds.start);
  const firstOffset = Math.ceil(startOffset / step) * step;
  const endOffset = view.end - bounds.start;
  const ticks: TrajectoryTick[] = [];
  for (let offset = firstOffset; offset <= endOffset + 1e-6; offset += step) {
    const value = bounds.start + offset;
    const fraction = (value - view.start) / span;
    if (fraction < -0.001 || fraction > 1.001) continue;
    ticks.push({
      value,
      fraction: Math.min(1, Math.max(0, fraction)),
      label: offset < 1 ? "0" : formatDuration(offset),
    });
  }
  return ticks;
}

/**
 * Pack overlapping spans within each lane into non-overlapping sub-rows so parallel calls stay
 * individually clickable and readable.
 */
export function layoutLaneSpans(
  spans: readonly TrajectorySpan[],
): ReadonlyMap<string, LaneSubRowLayout> {
  const result = new Map<string, LaneSubRowLayout>();
  const byLane: [TrajectorySpan[], TrajectorySpan[], TrajectorySpan[]] = [[], [], []];
  for (const span of spans) byLane[span.lane].push(span);

  for (const laneSpans of byLane) {
    const sorted = [...laneSpans].sort(
      (left, right) => left.start - right.start || right.end - left.end || left.index - right.index,
    );
    const rowEnds: number[] = [];
    const assigned: { id: string; subRow: number }[] = [];
    for (const span of sorted) {
      let row = rowEnds.findIndex((end) => end <= span.start);
      if (row === -1) {
        row = rowEnds.length;
        rowEnds.push(span.end);
      } else {
        rowEnds[row] = Math.max(rowEnds[row] ?? span.end, span.end);
      }
      assigned.push({ id: span.record.id, subRow: row });
    }
    const laneRows = Math.max(1, rowEnds.length);
    for (const item of assigned) {
      result.set(item.id, { subRow: item.subRow, laneRows });
    }
  }
  return result;
}

export interface ProjectedDomSpan {
  span: TrajectorySpan;
  leftPct: number;
  widthPct: number;
  topPx: number;
  heightPx: number;
  showLabel: boolean;
}

/** Project a visible slice into positioned DOM span boxes for detailed (non-dense) rendering. */
export function projectDomSpans(
  spans: readonly TrajectorySpan[],
  view: TrajectoryTimeRange,
  widthPx: number,
  laneHeight: number,
): ProjectedDomSpan[] {
  const duration = Math.max(1e-6, view.end - view.start);
  const layout = layoutLaneSpans(spans);
  return spans.map((span) => {
    const clampedStart = Math.max(view.start, span.start);
    const clampedEnd = Math.min(view.end, span.end);
    const leftPct = ((clampedStart - view.start) / duration) * 100;
    const widthPct = Math.max(0, ((clampedEnd - clampedStart) / duration) * 100);
    const spanWidthPx = (widthPct / 100) * widthPx;

    const info = layout.get(span.record.id) ?? { subRow: 0, laneRows: 1 };
    const maxVisibleRows = Math.max(1, Math.min(info.laneRows, Math.floor((laneHeight - 2) / 6)));
    const row = info.subRow % maxVisibleRows;
    const gap = maxVisibleRows > 1 ? 2 : 0;
    const heightPx = Math.max(
      5,
      Math.min(22, Math.floor((laneHeight - 4 - gap * (maxVisibleRows - 1)) / maxVisibleRows)),
    );
    const totalHeight = heightPx * maxVisibleRows + gap * (maxVisibleRows - 1);
    const topPx = Math.round(
      4 +
        span.lane * laneHeight +
        Math.max(0, Math.floor((laneHeight - totalHeight) / 2)) +
        row * (heightPx + gap),
    );
    return {
      span,
      leftPct,
      widthPct,
      topPx,
      heightPx,
      showLabel: spanWidthPx >= 46 && heightPx >= 13,
    };
  });
}

/** Multi-line native tooltip fallback for a timeline span. */
export function formatSpanTitle(span: TrajectorySpan): string {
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
