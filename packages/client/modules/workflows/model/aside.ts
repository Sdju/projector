import type { AgentPresetView } from "@ai-projector/core/modules/agent-preset/index.ts";
import type {
  WorkflowDescriptor,
  WorkflowRunSummary,
  WorkflowSource,
} from "@ai-projector/core/modules/workflows/index.ts";

export const WORKFLOW_SOURCE_ORDER: { key: WorkflowSource; label: string }[] = [
  { key: "project", label: "Проект (.projector/workflows)" },
  { key: "user", label: "Пользователь" },
  { key: "builtin", label: "Встроенные" },
];

function matchesQuery(query: string, values: (string | undefined)[]): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return values.some((value) => (value ?? "").toLowerCase().includes(needle));
}

export function visibleWorkflowPresets(
  presets: AgentPresetView[],
  query: string,
): AgentPresetView[] {
  return presets.filter((preset) =>
    matchesQuery(query, [preset.title, preset.description, preset.workflowId]),
  );
}

export function isActiveWorkflowRun(run: WorkflowRunSummary): boolean {
  return run.status === "running" || run.status === "needs-user" || run.status === "queued";
}

export function activeWorkflowRuns(runs: WorkflowRunSummary[]): WorkflowRunSummary[] {
  return runs.filter(isActiveWorkflowRun);
}

export function recentWorkflowRuns(runs: WorkflowRunSummary[]): WorkflowRunSummary[] {
  return runs.filter((run) => !isActiveWorkflowRun(run)).slice(0, 8);
}

export function groupedWorkflows(
  workflows: WorkflowDescriptor[],
  query: string,
): { key: WorkflowSource; label: string; items: WorkflowDescriptor[] }[] {
  const visible = workflows.filter((item) =>
    matchesQuery(query, [item.title, item.id, item.description, item.slot]),
  );
  return WORKFLOW_SOURCE_ORDER.map((group) => ({
    ...group,
    items: visible.filter((item) => item.source === group.key),
  })).filter((group) => group.items.length > 0);
}
