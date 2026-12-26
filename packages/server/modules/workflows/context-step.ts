import type {
  WorkflowStepKind,
  WorkflowStepRecord,
} from "@ai-projector/core/modules/workflows/index.ts";
import { errorMessage, truncatePreview, withTimeout } from "./context-io.ts";

export interface StepHooks {
  signal: AbortSignal;
  checkpoints: ReadonlyMap<string, unknown>;
  saveCheckpoint?(id: string, result: unknown): void;
  onStepStart(step: WorkflowStepRecord): void;
  onStepUpdate(stepId: string, patch: Partial<WorkflowStepRecord>): void;
}

export function createStepRunner(hooks: StepHooks, scope?: { parentId?: string; branch?: string }) {
  let lastDeps: string[] | undefined;
  const localIds = new Set<string>();
  const resolveDep = (dep: string) =>
    scope?.branch && localIds.has(dep) ? `${scope.branch}/${dep}` : dep;

  async function runTrackedStep<T>(
    id: string,
    label: string,
    kind: WorkflowStepKind,
    fn: (stepId: string) => Promise<T> | T,
    options?: {
      input?: unknown;
      retries?: number;
      timeoutMs?: number;
      after?: string[];
      container?: { parentId: string; branch: string };
      trackSequence?: boolean;
    },
  ): Promise<T> {
    if (hooks.signal.aborted) throw new Error("Запуск workflow остановлен.");
    const container = options?.container;
    const localId = container ? container.branch : id;
    if (!localId.trim()) throw new Error(`Пустой или повторный идентификатор шага «${localId}».`);
    const scopedId = container
      ? `${container.parentId}/${container.branch}`
      : scope?.branch
        ? `${scope.branch}/${id}`
        : id;
    const dependsOn = options?.after
      ? options.after.map(resolveDep)
      : !container && lastDeps
        ? [...lastDeps]
        : undefined;
    if (!container) {
      localIds.add(id);
      if (options?.trackSequence !== false) lastDeps = [scopedId];
    }

    const step: WorkflowStepRecord = {
      id: scopedId,
      label,
      kind,
      parentId: container?.parentId ?? scope?.parentId,
      branch: container?.branch ?? scope?.branch,
      dependsOn,
      status: "running",
      startedAt: Date.now(),
    };
    if (hooks.checkpoints.has(scopedId)) {
      const cachedOutput = hooks.checkpoints.get(scopedId) as T;
      hooks.onStepStart({
        ...step,
        status: "done",
        endedAt: step.startedAt,
        output: truncatePreview(cachedOutput),
        cached: true,
      });
      return cachedOutput;
    }
    if (options?.input !== undefined) step.input = truncatePreview(options.input);
    hooks.onStepStart(step);

    const maxAttempts = Math.max(1, (options?.retries ?? 0) + 1);
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const result = await withTimeout(
          Promise.resolve(fn(scopedId)),
          options?.timeoutMs,
          hooks.signal,
        );
        hooks.saveCheckpoint?.(scopedId, result);
        hooks.onStepUpdate(scopedId, {
          status: "done",
          endedAt: Date.now(),
          output: truncatePreview(result),
        });
        return result;
      } catch (error) {
        lastError = error;
        if (hooks.signal.aborted || attempt >= maxAttempts) {
          hooks.onStepUpdate(scopedId, {
            status: "error",
            endedAt: Date.now(),
            error: errorMessage(error),
          });
          throw error;
        }
      }
    }
    throw lastError;
  }

  return {
    runTrackedStep,
    getLastDeps: () => lastDeps,
    setLastDeps: (deps: string[]) => {
      lastDeps = deps;
    },
  };
}
