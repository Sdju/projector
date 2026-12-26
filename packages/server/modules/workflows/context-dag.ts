import type {
  WorkflowContext,
  WorkflowDagNode,
  WorkflowDagOptions,
  WorkflowLoopOptions,
  WorkflowLoopResult,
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
      trackSequence?: boolean;
    },
  ): Promise<T>;
  getLastDeps(): string[] | undefined;
  setLastDeps(deps: string[]): void;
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
  const defaultRootAfter = options?.after ?? helpers.getLastDeps() ?? [];
  const promises = new Map<string, Promise<unknown>>();

  const runNode = (nodeId: string): Promise<unknown> => {
    const existing = promises.get(nodeId);
    if (existing) return existing;

    const spec = nodes[nodeId]!;
    const rawDeps = spec.after ?? [];
    const internalDeps = rawDeps.filter((dep) => nodeIdSet.has(dep));
    const externalDeps = rawDeps.filter((dep) => !nodeIdSet.has(dep));
    const rootAfter = rawDeps.length === 0 ? defaultRootAfter : [];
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
          // An explicit empty list marks an independent DAG root.
          after: dependsOn,
          trackSequence: false,
        },
      );
    })();

    promises.set(nodeId, promise);
    return promise;
  };

  const results = await Promise.all(nodeIds.map(async (id) => [id, await runNode(id)] as const));
  const internalParents = new Set(
    nodeIds.flatMap((id) => (nodes[id]!.after ?? []).filter((dep) => nodeIdSet.has(dep))),
  );
  const leafIds = nodeIds.filter((id) => !internalParents.has(id)).map((id) => `${prefix}${id}`);
  if (leafIds.length) helpers.setLastDeps(leafIds);
  return Object.fromEntries(results) as {
    [K in keyof TNodes]: Awaited<ReturnType<TNodes[K]["run"]>>;
  };
}

export interface LoopExecutionHelpers {
  signal: AbortSignal;
  runBranch<T>(
    parentId: string,
    branch: string,
    label: string,
    fn: (ctx: WorkflowContext) => T | Promise<T>,
    input?: unknown,
    after?: string[],
  ): Promise<T>;
}

export async function executeParallel<T extends Record<string, (ctx: WorkflowContext) => unknown>>(
  helpers: LoopExecutionHelpers,
  parentStepId: string,
  branches: T,
): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const entries = Object.entries(branches);
  const results = await Promise.all(
    entries.map(async ([branchName, fn]) => {
      const value = await helpers.runBranch(parentStepId, branchName, branchName, fn);
      return [branchName, value] as const;
    }),
  );
  return Object.fromEntries(results) as { [K in keyof T]: Awaited<ReturnType<T[K]>> };
}

const MAX_LOOP_ITERATIONS_CAP = 100;

export async function executeLoop<TState, TValue>(
  helpers: LoopExecutionHelpers,
  loopStepId: string,
  options: WorkflowLoopOptions<TState, TValue>,
): Promise<WorkflowLoopResult<TValue>> {
  const maxIterations = Math.max(
    1,
    Math.min(Math.floor(options.maxIterations), MAX_LOOP_ITERATIONS_CAP),
  );
  let state = options.initial;
  let lastValue: TValue | undefined;

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    if (helpers.signal.aborted) throw new Error("Запуск workflow остановлен.");
    const outcome = await helpers.runBranch(
      loopStepId,
      `iter-${iteration}`,
      `Итерация ${iteration}`,
      (ctx) => options.run(state, ctx, iteration),
      state,
      iteration > 1 ? [`${loopStepId}/iter-${iteration - 1}`] : undefined,
    );
    if (outcome.done) {
      const finalValue = (
        outcome.value !== undefined ? outcome.value : (outcome.next ?? state)
      ) as TValue;
      return { value: finalValue, iterations: iteration, exhausted: false };
    }
    if (outcome.value !== undefined) lastValue = outcome.value;
    if (outcome.next !== undefined) state = outcome.next;
  }

  return {
    value: (lastValue !== undefined ? lastValue : state) as TValue,
    iterations: maxIterations,
    exhausted: true,
  };
}
