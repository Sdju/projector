import type {
  WorkflowContext,
  WorkflowDagNode,
  WorkflowDagOptions,
  WorkflowStepKind,
} from "@ai-projector/core/modules/workflows/index.ts";

export interface DagExecutionHelpers {
  signal: AbortSignal;
  scopeBranch?: string;
  runTrackedStep<T>(
    id: string,
    label: string,
    kind: WorkflowStepKind,
    fn: (stepId: string) => Promise<T> | T,
    options?: {
      input?: unknown;
      retries?: number;
      timeoutMs?: number;
      after?: string[];
    },
  ): Promise<T>;
  createScopedContext(parentId: string, branch: string): WorkflowContext;
}

function assertAcyclic(
  nodes: Record<string, WorkflowDagNode<Record<string, unknown>, unknown>>,
): void {
  const ids = new Set(Object.keys(nodes));
  const state = new Map<string, "visiting" | "done">();

  const visit = (id: string, stack: string[]) => {
    const current = state.get(id);
    if (current === "done") return;
    if (current === "visiting") {
      const start = stack.indexOf(id);
      const cycle = [...stack.slice(Math.max(0, start)), id].join(" → ");
      throw new Error(`Обнаружен цикл в ctx.dag: ${cycle}.`);
    }
    state.set(id, "visiting");
    for (const dep of nodes[id]?.after ?? []) {
      if (ids.has(dep)) {
        visit(dep, [...stack, id]);
      }
    }
    state.set(id, "done");
  };

  for (const id of ids) {
    visit(id, []);
  }
}

export async function executeDag<
  TNodes extends Record<string, WorkflowDagNode<Record<string, any>, unknown>>,
>(
  helpers: DagExecutionHelpers,
  nodes: TNodes,
  options?: WorkflowDagOptions,
): Promise<{ [K in keyof TNodes]: Awaited<ReturnType<TNodes[K]["run"]>> }> {
  assertAcyclic(nodes);
  const nodeIds = Object.keys(nodes);
  const nodeIdSet = new Set(nodeIds);
  const prefix = helpers.scopeBranch ? `${helpers.scopeBranch}/` : "";
  const promises = new Map<string, Promise<unknown>>();

  const runNode = (nodeId: string): Promise<unknown> => {
    const existing = promises.get(nodeId);
    if (existing) return existing;

    const spec = nodes[nodeId]!;
    const rawDeps = spec.after ?? [];
    const internalDeps = rawDeps.filter((dep) => nodeIdSet.has(dep));
    const externalDeps = rawDeps.filter((dep) => !nodeIdSet.has(dep));
    const rootAfter = rawDeps.length === 0 ? (options?.after ?? []) : [];
    const dependsOn = [
      ...rootAfter,
      ...externalDeps,
      ...internalDeps.map((dep) => `${prefix}${dep}`),
    ];

    const promise = (async () => {
      const depEntries = await Promise.all(
        internalDeps.map(async (dep) => [dep, await runNode(dep)] as const),
      );
      if (helpers.signal.aborted) throw new Error("Запуск workflow остановлен.");
      const deps = Object.fromEntries(depEntries);
      return helpers.runTrackedStep(
        nodeId,
        spec.label ?? nodeId,
        "step",
        (stepId) => spec.run(deps, helpers.createScopedContext(stepId, nodeId)),
        {
          input: spec.input !== undefined ? spec.input : internalDeps.length ? deps : undefined,
          retries: spec.retries,
          timeoutMs: spec.timeoutMs,
          after: dependsOn.length ? dependsOn : undefined,
        },
      );
    })();

    promises.set(nodeId, promise);
    return promise;
  };

  const results = await Promise.all(nodeIds.map(async (id) => [id, await runNode(id)] as const));
  return Object.fromEntries(results) as {
    [K in keyof TNodes]: Awaited<ReturnType<TNodes[K]["run"]>>;
  };
}
