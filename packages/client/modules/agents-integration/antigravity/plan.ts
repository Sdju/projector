import type { AgentPlanCall, AgentPlanItem } from "../catalog/index.ts";

const PLAN_TOOL_RE = /^(?:run(?:ning)?\s+)?update_steps\??$/i;

const STATUSES: Record<string, AgentPlanItem["status"]> = {
  pending: "pending",
  in_progress: "in_progress",
  done: "completed",
  completed: "completed",
  skipped: "skipped",
  failed: "failed",
};

/** Whether a tool call name is Antigravity's `update_steps` (raw ACP title or normalized). */
export const isAntigravityPlanTool = (name: string): boolean => PLAN_TOOL_RE.test(name.trim());

/** Antigravity's `update_steps`: `{ steps: [{ title, status }] }`. */
export function readAntigravityPlan(call: AgentPlanCall): AgentPlanItem[] | undefined {
  if (!isAntigravityPlanTool(call.name) || !call.input) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(call.input);
  } catch {
    return undefined;
  }
  const steps = (value as { steps?: unknown }).steps;
  if (!Array.isArray(steps)) return undefined;
  return steps.flatMap((item): AgentPlanItem[] => {
    if (!item || typeof item !== "object") return [];
    const { title, status } = item as Record<string, unknown>;
    const state = typeof status === "string" ? STATUSES[status] : undefined;
    if (typeof title !== "string" || !title.trim() || !state) return [];
    return [{ content: title, status: state }];
  });
}
