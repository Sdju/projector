import { createHash } from "node:crypto";
import type { LoadedWorkflow } from "./loader.ts";
import { HttpError } from "../http/index.ts";
import { checkpointData, restoreCheckpoint } from "./checkpoint-data.ts";
import type {
  WorkflowRun,
  WorkflowStepRecord,
  StartWorkflowRequest,
} from "@ai-projector/core/modules/workflows/index.ts";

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
  const byId = new Map(previous.steps.map((step) => [step.id, step]));
  const hasCachedAncestor = (step: WorkflowStepRecord): boolean => {
    const seen = new Set<string>();
    let parentId = step.parentId;
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = byId.get(parentId);
      if (!parent) break;
      if (parent.status === "done" && !invalidated.has(parent.id)) return true;
      parentId = parent.parentId;
    }
    return false;
  };
  for (const step of previous.steps) {
    if (invalidated.has(step.id) || step.status !== "done" || hasCachedAncestor(step)) continue;
    checkpoints.set(step.id, restoreCheckpoint(previous, step.id));
  }
  return checkpoints;
}

export function invalidatedStepIds(previous: WorkflowRun, fromStepId?: string): Set<string> {
  const invalidated = new Set<string>();
  if (!fromStepId) return invalidated;
  const steps = previous.steps;
  const byId = new Map(steps.map((step) => [step.id, step]));
  // Re-enter containers on the path to the target, keeping independent siblings.
  const ancestors = new Set<string>();
  let child = byId.get(fromStepId);
  while (child?.parentId && !ancestors.has(child.parentId)) {
    ancestors.add(child.parentId);
    invalidated.add(child.parentId);
    child = byId.get(child.parentId);
  }
  invalidated.add(fromStepId);
  const rootIndex = steps.findIndex((step) => step === child);
  if (rootIndex >= 0 && !steps.some((step) => !step.parentId && step.dependsOn !== undefined)) {
    for (const step of steps.slice(rootIndex + 1)) {
      if (!step.parentId) invalidated.add(step.id);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const step of steps) {
      if (invalidated.has(step.id)) continue;
      const rerunParent =
        step.parentId && invalidated.has(step.parentId) && !ancestors.has(step.parentId);
      if (rerunParent || step.dependsOn?.some((id) => invalidated.has(id))) {
        invalidated.add(step.id);
        changed = true;
        let parent = step.parentId;
        while (parent && !invalidated.has(parent)) {
          invalidated.add(parent);
          ancestors.add(parent);
          parent = byId.get(parent)?.parentId;
        }
      }
    }
  }
  return invalidated;
}

export function prepareCheckpoints(
  loaded: LoadedWorkflow,
  options: StartWorkflowRequest,
  cwd?: string,
  previous?: WorkflowRun,
) {
  const version =
    loaded.descriptor.source +
    ":" +
    (loaded.descriptor.hash ??
      createHash("sha256").update(loaded.definition!.run.toString()).digest("hex"));
  if (
    previous &&
    (previous.workflowId !== loaded.definition!.id ||
      previous.projectId !== options.projectId ||
      previous.cwd !== cwd ||
      checkpointData.get(previous)?.version !== version)
  ) {
    throw new HttpError(
      409,
      "Запуск относится к другому проекту или версии workflow. Начните новый запуск.",
    );
  }
  if (
    options.fromStepId !== undefined &&
    !previous?.steps.some((step) => step.id === options.fromStepId)
  ) {
    throw new HttpError(400, "Шаг возобновления не найден.");
  }
  return { version, checkpoints: buildCheckpointMap(previous, options.fromStepId) };
}
