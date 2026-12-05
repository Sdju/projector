import type { WorkflowStepRecord } from "@ai-projector/core/modules/workflows/index.ts";

export interface LoopBackSpec {
  loopId: string;
  entryNodeId: string;
  exitNodeId: string;
  bodyNodeIds: string[];
  iterationsCount: number;
  status: WorkflowStepRecord["status"];
}

export interface CollapsedGraphInput {
  steps: WorkflowStepRecord[];
  iterationsByNodeId: Map<string, WorkflowStepRecord[]>;
  loopBacks: LoopBackSpec[];
}

function parseLoopIterPath(
  stepId: string,
  loopId: string,
): { iterIndex: number; relPath: string } | undefined {
  const prefix = `${loopId}/iter-`;
  if (!stepId.startsWith(prefix)) return undefined;
  const rest = stepId.slice(prefix.length);
  const slash = rest.indexOf("/");
  if (slash === -1) return undefined;
  const iterIndex = Number(rest.slice(0, slash));
  const relPath = rest.slice(slash + 1);
  if (!Number.isFinite(iterIndex) || !relPath) return undefined;
  return { iterIndex, relPath };
}

/**
 * Collapses `ctx.loop` container and iteration wrappers into a single chain of
 * inner body nodes plus a loop-back arc spec, preserving all iteration records
 * for inspection.
 */
export function collapseLoopSteps(
  rawSteps: WorkflowStepRecord[],
  selectedStepId?: string,
): CollapsedGraphInput {
  const iterationsByNodeId = new Map<string, WorkflowStepRecord[]>();
  const loopBacks: LoopBackSpec[] = [];

  const loopSteps = rawSteps.filter((step) => step.kind === "loop");
  if (!loopSteps.length) {
    return { steps: rawSteps, iterationsByNodeId, loopBacks };
  }

  const hiddenIds = new Set<string>();
  const bodyInsertions = new Map<string, WorkflowStepRecord[]>();
  const loopExitMap = new Map<string, string[]>();

  for (const loopStep of loopSteps) {
    const loopId = loopStep.id;
    const iterContainers = rawSteps.filter((step) => step.parentId === loopId);
    const bodyGroups = new Map<string, { iterIndex: number; step: WorkflowStepRecord }[]>();
    const bodyOrder: string[] = [];

    for (const step of rawSteps) {
      const parsed = parseLoopIterPath(step.id, loopId);
      if (!parsed) continue;
      let list = bodyGroups.get(parsed.relPath);
      if (!list) {
        list = [];
        bodyGroups.set(parsed.relPath, list);
        bodyOrder.push(parsed.relPath);
      }
      list.push({ iterIndex: parsed.iterIndex, step });
    }

    if (!bodyOrder.length) continue;

    hiddenIds.add(loopId);
    for (const container of iterContainers) hiddenIds.add(container.id);
    for (const group of bodyGroups.values()) {
      for (const item of group) hiddenIds.add(item.step.id);
    }

    const relToBodyId = new Map<string, string>();
    const relDepsMap = new Map<string, Set<string>>();
    const referencedWithin = new Set<string>();

    for (const relPath of bodyOrder) {
      relToBodyId.set(relPath, `${loopId}/__body__/${relPath}`);
      relDepsMap.set(relPath, new Set());
    }

    for (const relPath of bodyOrder) {
      const group = bodyGroups.get(relPath)!;
      const deps = relDepsMap.get(relPath)!;
      for (const { step } of group) {
        for (const dep of step.dependsOn ?? []) {
          const parsedDep = parseLoopIterPath(dep, loopId);
          if (parsedDep && relToBodyId.has(parsedDep.relPath) && parsedDep.relPath !== relPath) {
            deps.add(parsedDep.relPath);
            referencedWithin.add(parsedDep.relPath);
          }
        }
        if (step.parentId) {
          const parsedParent = parseLoopIterPath(step.parentId, loopId);
          if (
            parsedParent &&
            relToBodyId.has(parsedParent.relPath) &&
            parsedParent.relPath !== relPath
          ) {
            deps.add(parsedParent.relPath);
            referencedWithin.add(parsedParent.relPath);
          }
        }
      }
    }

    const entryRels = bodyOrder.filter((rel) => (relDepsMap.get(rel)?.size ?? 0) === 0);
    const exitRels = bodyOrder.filter((rel) => !referencedWithin.has(rel));
    const effectiveEntries = entryRels.length ? entryRels : [bodyOrder[0]!];
    const effectiveExits = exitRels.length ? exitRels : [bodyOrder[bodyOrder.length - 1]!];

    const syntheticBodySteps: WorkflowStepRecord[] = [];
    for (const relPath of bodyOrder) {
      const group = bodyGroups.get(relPath)!;
      group.sort((a, b) => a.iterIndex - b.iterIndex);
      const allIterations = group.map((g) => g.step);
      const activeStep =
        (selectedStepId ? allIterations.find((s) => s.id === selectedStepId) : undefined) ??
        allIterations[allIterations.length - 1]!;

      const syntheticStep: WorkflowStepRecord = {
        ...activeStep,
        id: activeStep.id,
        parentId: loopStep.parentId,
      };
      relToBodyId.set(relPath, syntheticStep.id);
      syntheticBodySteps.push(syntheticStep);
      iterationsByNodeId.set(syntheticStep.id, allIterations);
    }

    for (let i = 0; i < bodyOrder.length; i++) {
      const relPath = bodyOrder[i]!;
      const step = syntheticBodySteps[i]!;
      const internalDeps = [...(relDepsMap.get(relPath) ?? [])].map((dep) => relToBodyId.get(dep)!);
      const isEntry = effectiveEntries.includes(relPath);
      const dependsOn = isEntry ? [...(loopStep.dependsOn ?? []), ...internalDeps] : internalDeps;
      step.dependsOn = dependsOn.length ? [...new Set(dependsOn)] : undefined;
    }

    bodyInsertions.set(loopId, syntheticBodySteps);
    loopExitMap.set(
      loopId,
      effectiveExits.map((rel) => relToBodyId.get(rel)!),
    );

    const maxIter = Math.max(
      iterContainers.length,
      ...Array.from(bodyGroups.values()).map((g) => g.length),
    );
    loopBacks.push({
      loopId,
      entryNodeId: relToBodyId.get(effectiveEntries[0]!)!,
      exitNodeId: relToBodyId.get(effectiveExits[effectiveExits.length - 1]!)!,
      bodyNodeIds: syntheticBodySteps.map((s) => s.id),
      iterationsCount: maxIter,
      status: loopStep.status,
    });
  }

  if (!hiddenIds.size) {
    return { steps: rawSteps, iterationsByNodeId, loopBacks };
  }

  const collapsed: WorkflowStepRecord[] = [];
  for (const step of rawSteps) {
    const inserted = bodyInsertions.get(step.id);
    if (inserted) {
      collapsed.push(...inserted);
      continue;
    }
    if (hiddenIds.has(step.id)) continue;

    let dependsOn = step.dependsOn;
    if (dependsOn?.some((dep) => loopExitMap.has(dep))) {
      dependsOn = [...new Set(dependsOn.flatMap((dep) => loopExitMap.get(dep) ?? [dep]))];
    }
    collapsed.push(dependsOn === step.dependsOn ? step : { ...step, dependsOn });
  }

  return { steps: collapsed, iterationsByNodeId, loopBacks };
}
