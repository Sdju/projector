export interface CodexUsageWindow {
  usedPercent: number;
  windowDurationMins: number;
  resetsAt: number | null;
}

export interface CodexUsage {
  status: "ready" | "unavailable";
  rolling: CodexUsageWindow | null;
  weekly: CodexUsageWindow | null;
  checkedAt: number;
  message: string | null;
}
