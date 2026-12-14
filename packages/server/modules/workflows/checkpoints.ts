import type { WorkflowRun } from "@ai-projector/core/modules/workflows/index.ts";

/**
 * Checkpoint values reused when starting a new run from `fromStepId`.
 * Sequential steps without `dependsOn` after the resume point are dropped.
 * Independent DAG siblings keep their done output even if they finished later.
 */
export function buildCheckpointMap(
  previous?: WorkflowRun,
  fromStepId?: string,
): Map<string, unknown> {
  const checkpoints = new Map<string, unknown>();
  if (!previous) return checkpoints;
  const invalidated = invalidatedStepIds(previous, fromStepId);
  for (const step of previous.steps) {
    if (invalidated.has(step.id)) continue;
    if (step.status === "done") checkpoints.set(step.id, step.output);
  }
  return checkpoints;
}

export function invalidatedStepIds(previous: WorkflowRun, fromStepId?: string): Set<string> {
  const invalidated = new Set<string>();
  if (!fromStepId) return invalidated;
  const fromIndex = previous.steps.findIndex((step) => step.id === fromStepId);
  const fromStep = fromIndex >= 0 ? previous.steps[fromIndex] : undefined;
  const hasExplicitDependencies = previous.steps.some((step) => step.dependsOn?.length);
  const sequentialFrom = !fromStep?.dependsOn?.length && !hasExplicitDependencies;
  invalidated.add(fromStepId);
  let changed = true;
  while (changed) {
    changed = false;
    for (let index = 0; index < previous.steps.length; index++) {
      const step = previous.steps[index]!;
      if (invalidated.has(step.id)) continue;
      const dependsOnFailed = Boolean(step.dependsOn?.some((id) => invalidated.has(id)));
      const parentOfFailed = previous.steps.some(
        (child) => child.parentId === step.id && invalidated.has(child.id),
      );
      const sequentialTail =
        sequentialFrom && fromIndex >= 0 && index >= fromIndex && !step.dependsOn?.length;
      if (dependsOnFailed || parentOfFailed || sequentialTail) {
        invalidated.add(step.id);
        changed = true;
      }
    }
  }
  return invalidated;
}
