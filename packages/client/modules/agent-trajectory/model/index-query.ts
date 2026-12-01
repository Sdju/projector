/**
 * Spatial index over timeline spans: sorted by `start` with a prefix-max `end` array so range
 * queries and point hit-testing run in O(log N + K) instead of O(N).
 */

import type { TrajectoryBoundary, TrajectorySpan, TrajectoryTimeRange } from "./timeline.ts";

export interface TimelineIndex {
  readonly sorted: readonly TrajectorySpan[];
  readonly prefixMaxEnd: Float64Array;
  readonly byId: ReadonlyMap<string, TrajectorySpan>;
}

/** Build an O(log N + K) query index and O(1) id lookup map for `spans`. */
export function createTimelineIndex(spans: readonly TrajectorySpan[]): TimelineIndex {
  const sorted = [...spans].sort(
    (left, right) => left.start - right.start || left.end - right.end || left.index - right.index,
  );
  const prefixMaxEnd = new Float64Array(sorted.length);
  const byId = new Map<string, TrajectorySpan>();
  let runningMax = -Infinity;
  for (let i = 0; i < sorted.length; i += 1) {
    const span = sorted[i]!;
    if (span.end > runningMax) runningMax = span.end;
    prefixMaxEnd[i] = runningMax;
    byId.set(span.record.id, span);
  }
  return { sorted, prefixMaxEnd, byId };
}

/** Binary search for the rightmost index where `sorted[i].start <= target`, or `-1`. */
function upperBoundStart(sorted: readonly TrajectorySpan[], target: number): number {
  let lo = 0;
  let hi = sorted.length - 1;
  let result = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]!.start <= target) {
      result = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return result;
}

/** Return all spans overlapping `[range.start, range.end]` in O(log N + K) time. */
export function queryTimelineSpans(
  index: TimelineIndex,
  range: TrajectoryTimeRange,
): TrajectorySpan[] {
  const { sorted, prefixMaxEnd } = index;
  const right = upperBoundStart(sorted, range.end);
  if (right < 0) return [];
  const matches: TrajectorySpan[] = [];
  for (let i = right; i >= 0; i -= 1) {
    if (prefixMaxEnd[i]! < range.start) break;
    const span = sorted[i]!;
    if (span.end >= range.start) matches.push(span);
  }
  matches.reverse();
  return matches;
}

/**
 * Find the topmost span in `lane` covering `time` (with a small tolerance in domain units for
 * thin/point spans). Runs in O(log N + local overlaps).
 */
export function hitTestTimelineSpan(
  index: TimelineIndex,
  time: number,
  lane: 0 | 1 | 2,
  tolerance: number,
): TrajectorySpan | null {
  const { sorted, prefixMaxEnd } = index;
  const queryStart = time - tolerance;
  const queryEnd = time + tolerance;
  const right = upperBoundStart(sorted, queryEnd);
  if (right < 0) return null;
  let best: TrajectorySpan | null = null;
  let bestDistance = Infinity;
  for (let i = right; i >= 0; i -= 1) {
    if (prefixMaxEnd[i]! < queryStart) break;
    const span = sorted[i]!;
    if (span.lane !== lane || span.end < queryStart) continue;
    const center = (span.start + span.end) / 2;
    const inside = time >= span.start && time <= span.end;
    const distance = inside ? Math.abs(time - center) * 0.001 : Math.abs(time - center) + 1;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = span;
    }
  }
  return best;
}

/** Keep visible turn boundaries spaced by at least `minGapPx` so dense timelines never flood the DOM. */
export function decimateBoundaries(
  boundaries: readonly TrajectoryBoundary[],
  view: TrajectoryTimeRange,
  widthPx: number,
  minGapPx = 36,
): Array<TrajectoryBoundary & { fraction: number }> {
  const duration = Math.max(1e-6, view.end - view.start);
  const safeWidth = Math.max(1, widthPx);
  const result: Array<TrajectoryBoundary & { fraction: number }> = [];
  let lastX = -Infinity;
  for (const boundary of boundaries) {
    const fraction = (boundary.time - view.start) / duration;
    if (fraction < -0.01 || fraction > 1.01) continue;
    const x = fraction * safeWidth;
    if (x - lastX < minGapPx) continue;
    lastX = x;
    result.push({ ...boundary, fraction });
  }
  return result;
}
