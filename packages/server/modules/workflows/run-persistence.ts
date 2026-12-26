import { checkpointData } from "./checkpoint-data.ts";
import type { WorkflowRun } from "@ai-projector/core/modules/workflows/index.ts";
import { scheduleWorkflowBroadcast } from "./run-state.ts";
import { writeRunRecord } from "./store.ts";

const SAVE_ERROR_PREFIX = "Не удалось сохранить историю запуска workflow";

export type WorkflowRunSaveOutcome = { ok: true } | { ok: false; error: unknown };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function workflowSaveErrorMessage(error: unknown): string {
  return `${SAVE_ERROR_PREFIX}: ${errorText(error)}`;
}

/**
 * Serializes run snapshots for `run.json`. A failed write is recorded on the live run and never
 * rejects the queue, so the next snapshot can still be saved and clear the degradation marker.
 */
export function createWorkflowRunPersistence(run: WorkflowRun) {
  let chain: Promise<void> = Promise.resolve();

  const snapshot = (): WorkflowRun => {
    const copy = JSON.parse(JSON.stringify(run)) as WorkflowRun;
    const data = checkpointData.get(run);
    if (data)
      checkpointData.set(copy, {
        version: data.version,
        values: { ...data.values },
        rev: data.rev,
      });
    delete copy.saveError;
    return copy;
  };

  const save = async (record: WorkflowRun): Promise<WorkflowRunSaveOutcome> => {
    try {
      await writeRunRecord(record);
      if (run.saveError !== undefined) {
        delete run.saveError;
        scheduleWorkflowBroadcast();
      }
      return { ok: true };
    } catch (error) {
      run.saveError = workflowSaveErrorMessage(error);
      scheduleWorkflowBroadcast();
      return { ok: false, error };
    }
  };

  const enqueue = (
    buildSnapshot: (record: WorkflowRun) => void,
  ): Promise<WorkflowRunSaveOutcome> => {
    // Even a serialization failure must wait its turn. An older write must not clear it.
    let next: () => Promise<WorkflowRunSaveOutcome>;
    try {
      const record = snapshot();
      buildSnapshot(record);
      next = () => save(record);
    } catch (error) {
      next = async () => {
        run.saveError = workflowSaveErrorMessage(error);
        scheduleWorkflowBroadcast();
        return { ok: false, error };
      };
    }
    const outcome = chain.then(next);
    chain = outcome.then(
      () => undefined,
      () => undefined,
    );
    return outcome;
  };

  return {
    persistCurrent(mutate?: (record: WorkflowRun) => void): Promise<WorkflowRunSaveOutcome> {
      return enqueue(mutate ?? (() => undefined));
    },
  };
}
