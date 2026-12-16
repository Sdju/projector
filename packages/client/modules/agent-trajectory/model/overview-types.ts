import type { TrajectoryData } from "./types.ts";
import type { TrajectoryScale, TrajectoryTimeRange, TrajectoryTimeline } from "./timeline.ts";

export interface TrajectoryOverviewProps {
  data: TrajectoryData;
  model: TrajectoryTimeline;
  scale: TrajectoryScale;
  range: TrajectoryTimeRange | null;
  selectedId: string | null;
  focusIds: ReadonlySet<string> | null;
  plotHeight?: number;
  filterByRange?: boolean;
}

export interface TrajectoryOverviewEmit {
  (event: "select", id: string): void;
  (event: "range", range: TrajectoryTimeRange | null): void;
  (event: "toggleFilter"): void;
}
