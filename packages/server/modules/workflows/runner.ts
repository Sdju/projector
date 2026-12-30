import { copyCheckpoint, initCheckpoints } from "./checkpoint-data.ts";
import { randomBytes } from "node:crypto";
import { dedupeMessageChips } from "@ai-projector/core/modules/agent-message/index.ts";
import {
  isWorkflowRunFinished,
  type StartWorkflowRequest,
  type WorkflowPendingQuestion,
  type WorkflowContext,
  type WorkflowRun,
  type WorkflowRunStatus,
  type WorkflowSlotId,
  type WorkflowStepRecord,
} from "@ai-projector/core/modules/workflows/index.ts";
import { ConflictError, HttpError } from "../http/index.ts";
import { createCanvasTask, checkTaskBinding } from "./canvas-task.ts";
import { bindWorkflowCanvas } from "./canvas.ts";
import { createWorkflowContext } from "./context.ts";
import { withWorkflowIdempotency } from "./idempotency.ts";
import { resolveRunInput } from "./input.ts";
import { closeOpenWorkflowSteps } from "./finalize.ts";
import { resolveSlotWorkflow, resolveWorkflow } from "./loader.ts";
import {
  readRetainedWorkflowRun,
  retainWorkflowRun,
  scheduleWorkflowBroadcast,
  waitIfRunPaused,
  workflowRunState,
  type ActiveWorkflowRun,
} from "./run-state.ts";
import { resolveProjectCwd } from "./runs.ts";
import { STOPPED_WORKFLOW_ERROR } from "./stale.ts";
import { prepareCheckpoints } from "./checkpoints.ts";
import { createWorkflowRunPersistence, workflowSaveErrorMessage } from "./run-persistence.ts";
import { pruneOldWorkflowRuns, readRunRecordWithCheckpoints } from "./store.ts";

const MAX_WORKFLOW_CALL_DEPTH = 10;

export interface StartWorkflowOptions extends StartWorkflowRequest {
  onStarted?: (runId: string) => void;
  /** Server-only finalization before a slot run completes. */
  finalize?: (ctx: WorkflowContext, output: unknown) => Promise<unknown>;
  cwd?: string;
  slot?: WorkflowSlotId;
  signal?: AbortSignal;
  parentRunId?: string;
  parentStepId?: string;
  callStack?: readonly string[];
  onStatusChange?: (status: WorkflowRunStatus) => void;
}

export async function startWorkflow(options: StartWorkflowOptions): Promise<WorkflowRun> {
  return withWorkflowIdempotency(
    `start:${options.workflowId}`,
    options.requestId,
    {
      workflowId: options.workflowId,
      projectId: options.projectId,
      input: options.input,
      parts: options.parts,
      resumeFromRunId: options.resumeFromRunId,
      fromStepId: options.fromStepId,
      stepOverrides: options.stepOverrides,
      canvas: options.canvas,
    },
    () => startWorkflowInner(options),
  );
}

async function startWorkflowInner(options: StartWorkflowOptions): Promise<WorkflowRun> {
  const loaded = await resolveWorkflow(options.workflowId, options.projectId);
  const definition = loaded.definition!;
  if ((definition.slot === "git.mergeWorktree") !== !!options.finalize)
    throw new HttpError(409, "Запустите слияние из рабочей копии");
  const callStack = options.callStack ?? [];
  if (callStack.includes(definition.id)) {
    const chain = [...callStack, definition.id].join(" → ");
    throw new HttpError(400, `Обнаружен циклический вызов workflow: ${chain}.`);
  }
  if (callStack.length >= MAX_WORKFLOW_CALL_DEPTH) {
    throw new HttpError(
      400,
      `Превышена максимальная глубина вложенности workflow (${MAX_WORKFLOW_CALL_DEPTH}).`,
    );
  }
  const nextCallStack = [...callStack, definition.id];
  const cwd = await resolveProjectCwd(options.projectId, options.cwd);
  const previous = options.resumeFromRunId
    ? (readRetainedWorkflowRun(options.resumeFromRunId) ??
      (await readRunRecordWithCheckpoints(options.resumeFromRunId)))
    : undefined;
  if (options.resumeFromRunId && !previous)
    throw new HttpError(404, `Запуск "${options.resumeFromRunId}" не найден.`);
  if (previous?.taskResolution)
    throw new HttpError(409, "Изменения уже приняты или отклонены. Начните новую задачу на Canvas");
  const { version, checkpoints } = prepareCheckpoints(loaded, options, cwd, previous);

  const parsedInput = await resolveRunInput(
    definition,
    options.projectId,
    options.input === undefined && previous?.canvas?.exclusive ? previous.input : options.input,
    !previous && options.useDefaults !== false,
  );
  const id = randomBytes(6).toString("hex");
  const now = Date.now();
  const mergedOverrides =
    previous?.stepOverrides || options.stepOverrides
      ? { ...previous?.stepOverrides, ...options.stepOverrides }
      : undefined;
  const mergedParts = dedupeMessageChips(previous?.parts, options.parts);
  const run: WorkflowRun = {
    id,
    workflowId: definition.id,
    workflowTitle: definition.title,
    projectId: options.projectId,
    cwd,
    slot: options.slot ?? definition.slot,
    status: "running",
    rev: 1,
    createdAt: now,
    startedAt: now,
    input: parsedInput,
    ...(mergedParts.length ? { parts: mergedParts } : {}),
    steps: [],
    ...(mergedOverrides && Object.keys(mergedOverrides).length > 0
      ? { stepOverrides: mergedOverrides }
      : {}),
    resumedFromRunId: options.resumeFromRunId,
    resumedFromStepId: options.fromStepId,
    parentRunId: options.parentRunId,
    parentStepId: options.parentStepId,
  };

  const controller = new AbortController();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", () => controller.abort(), { once: true });
  }

  if (definition.canvasTask || previous?.canvas?.exclusive) {
    const binding = previous?.canvas ?? options.canvas;
    if (!binding) throw new HttpError(400, "Запустите задачу из Canvas");
    run.canvas = { id: binding.id, blockId: binding.blockId, exclusive: true };
    run.taskWorktree = previous?.taskWorktree;
  }
  await checkTaskBinding(run, options, previous);
  const canvas = bindWorkflowCanvas(run, options, controller.signal, previous);
  let lastNotifiedStatus: WorkflowRunStatus = run.status;
  const saveCheckpoint = initCheckpoints(run, version);
  const persistence = createWorkflowRunPersistence(run);
  void persistence.persistCurrent();
  const persist = () => {
    run.rev += 1;
    if (run.status !== lastNotifiedStatus) {
      lastNotifiedStatus = run.status;
      options.onStatusChange?.(run.status);
    }
    void persistence.persistCurrent();
    scheduleWorkflowBroadcast();
  };

  const entry: ActiveWorkflowRun = {
    run,
    controller,
    done: Promise.resolve(run),
    pauseWaiters: new Set(),
    persist,
  };

  const task = run.canvas?.exclusive
    ? createCanvasTask(run, persist, controller.signal)
    : undefined;
  const ctx = createWorkflowContext({
    task,
    canvas,
    runId: id,
    workflowId: definition.id,
    projectId: options.projectId,
    cwd,
    signal: controller.signal,
    checkpoints,
    saveCheckpoint,
    runParts: () => run.parts,
    stepOverrides: () => run.stepOverrides,
    waitIfPaused: () => waitIfRunPaused(entry),
    onStepStart(step: WorkflowStepRecord) {
      if (!step.id.trim() || run.steps.some((existing) => existing.id === step.id))
        throw new Error(`Пустой или повторный идентификатор шага «${step.id}».`);
      if (step.cached) {
        const original = previous?.steps.find((item) => item.id === step.id);
        if (
          !original ||
          original.kind !== step.kind ||
          original.parentId !== step.parentId ||
          original.branch !== step.branch ||
          JSON.stringify(original.dependsOn) !== JSON.stringify(step.dependsOn)
        )
          throw new Error(`Структура шага «${step.id}» изменилась. Начните новый запуск.`);
        copyCheckpoint(previous, run, step.id);
      }
      run.steps.push(step);
      persist();
    },
    onStepUpdate(stepId: string, patch: Partial<WorkflowStepRecord>) {
      const target = run.steps.find((item) => item.id === stepId);
      if (!target) return;
      Object.assign(target, patch);
      if (patch.status === "needs-user") {
        if (entry.pauseWaiters.size === 0) run.status = "needs-user";
      } else if (
        run.status === "needs-user" &&
        patch.status === "running" &&
        !run.pending &&
        !run.steps.some((item) => item.status === "needs-user")
      ) {
        run.status = entry.pauseWaiters.size > 0 ? "paused" : "running";
      }
      persist();
    },
    async onRunSubWorkflow(request) {
      const targetProjectId = request.projectId ?? options.projectId;
      const targetCwd =
        request.cwd ??
        (request.projectId && request.projectId !== options.projectId ? undefined : cwd);

      let targetWorkflowId = request.workflowId;
      if (request.slot) {
        const resolved = await resolveSlotWorkflow(request.slot, targetProjectId);
        if (!resolved) {
          throw new HttpError(404, `Для слота "${request.slot}" не назначен workflow.`);
        }
        targetWorkflowId = resolved.descriptor.id;
      }
      if (!targetWorkflowId) {
        throw new HttpError(400, "Не указан workflowId или слот для запуска дочернего workflow.");
      }

      const child = await startWorkflow({
        workflowId: targetWorkflowId,
        projectId: targetProjectId,
        cwd: targetCwd,
        slot: request.slot,
        input: request.input,
        ...(run.parts?.length ? { parts: run.parts } : {}),
        signal: request.signal,
        parentRunId: id,
        parentStepId: request.parentStepId,
        callStack: nextCallStack,
        onStatusChange(status) {
          if (status === "needs-user" || status === "running") {
            request.onStatusChange(status);
          }
        },
      });
      request.onStarted({
        id: child.id,
        workflowId: child.workflowId,
        workflowTitle: child.workflowTitle,
      });

      const activeChild = workflowRunState.active.get(child.id);
      const finalChild = activeChild ? await activeChild.done : child;

      if (finalChild.parts?.length) {
        const merged = dedupeMessageChips(run.parts, finalChild.parts);
        if (merged.length) run.parts = merged;
      }

      if (finalChild.status === "error") {
        throw new Error(
          finalChild.error || `Дочерний workflow "${finalChild.workflowId}" завершился с ошибкой.`,
        );
      }
      if (finalChild.status === "stopped") {
        throw new Error(`Дочерний workflow "${finalChild.workflowId}" остановлен.`);
      }
      return {
        runId: finalChild.id,
        workflowId: finalChild.workflowId,
        output: finalChild.output,
      };
    },
    onAsk(question: WorkflowPendingQuestion) {
      controller.signal.throwIfAborted();
      if (run.pending) throw new ConflictError("Дождитесь ответа на предыдущий вопрос");
      const request = task?.requests.getStore();
      run.pending = request?.judge ? { ...question, judge: request.judge } : question;
      run.status = "needs-user";
      persist();
      return new Promise<string>((resolveAnswer, rejectAnswer) => {
        const onAbort = () => {
          entry.pendingAnswer = undefined;
          run.pending = undefined;
          rejectAnswer(new Error(STOPPED_WORKFLOW_ERROR));
        };
        controller.signal.addEventListener("abort", onAbort, { once: true });
        entry.pendingAnswer = {
          request,
          resolve(value: string) {
            controller.signal.removeEventListener("abort", onAbort);
            entry.pendingAnswer = undefined;
            run.pending = undefined;
            run.status = entry.pauseWaiters.size > 0 ? "paused" : "running";
            persist();
            if (request) request.answer = value;
            resolveAnswer(value);
          },
          reject(error: Error) {
            controller.signal.removeEventListener("abort", onAbort);
            entry.pendingAnswer = undefined;
            run.pending = undefined;
            rejectAnswer(error);
          },
        };
      });
    },
  });

  entry.done = (async () => {
    let finalStatus: WorkflowRunStatus;
    let finalError: string | undefined;
    let finalOutput: unknown;
    try {
      const rawOutput = await definition.run(ctx, parsedInput);
      finalOutput = definition.output ? definition.output.parse(rawOutput) : rawOutput;
      if (options.finalize) finalOutput = await options.finalize(ctx, finalOutput);
      finalStatus = controller.signal.aborted ? "stopped" : "done";
    } catch (error) {
      finalStatus = controller.signal.aborted ? "stopped" : "error";
      finalError = error instanceof Error ? error.message : String(error);
    }
    const endedAt = Date.now();
    run.pending = undefined;
    delete run.pauseRequested;
    run.endedAt = endedAt;
    if (isWorkflowRunFinished(finalStatus)) closeOpenWorkflowSteps(run, finalError, endedAt);
    if (finalStatus === "done") run.output = finalOutput;
    run.rev += 1;
    const saved = await persistence.persistCurrent((snapshot) => {
      snapshot.status = finalStatus;
      snapshot.pending = undefined;
      delete snapshot.pauseRequested;
      snapshot.endedAt = endedAt;
      if (finalStatus !== "done") delete snapshot.output;
      if (finalError !== undefined) snapshot.error = finalError;
      else delete snapshot.error;
    });
    if (saved.ok) {
      run.status = finalStatus;
      if (finalError !== undefined) run.error = finalError;
      else delete run.error;
      workflowRunState.active.delete(id);
      void pruneOldWorkflowRuns();
    } else {
      const message = workflowSaveErrorMessage(saved.error);
      run.status = finalStatus === "done" ? "error" : finalStatus;
      run.error = finalStatus === "done" ? message : (finalError ?? message);
      run.saveError = message;
      workflowRunState.active.delete(id);
      retainWorkflowRun(run);
    }
    if (run.status !== lastNotifiedStatus) {
      lastNotifiedStatus = run.status;
      options.onStatusChange?.(run.status);
    }
    scheduleWorkflowBroadcast();
    return run;
  })();

  workflowRunState.active.set(id, entry);
  options.onStarted?.(id);
  scheduleWorkflowBroadcast();
  return run;
}

export async function runWorkflowAndWait<TOutput = unknown>(
  options: StartWorkflowOptions,
): Promise<{ run: WorkflowRun; output: TOutput }> {
  const started = await startWorkflow(options);
  const active = workflowRunState.active.get(started.id);
  const finalRun = active ? await active.done : started;
  if (finalRun.status === "error")
    throw new HttpError(500, finalRun.error || "Ошибка выполнения workflow");
  if (finalRun.status === "stopped") throw new HttpError(499, "Запуск workflow остановлен");
  return { run: finalRun, output: finalRun.output as TOutput };
}

export async function runSlotWorkflow<TOutput = unknown>(
  slot: WorkflowSlotId,
  options: { projectId?: string; cwd?: string; input?: unknown; signal?: AbortSignal },
): Promise<{ run: WorkflowRun; output: TOutput }> {
  const resolved = await resolveSlotWorkflow(slot, options.projectId);
  if (!resolved) throw new HttpError(404, `Для слота "${slot}" не назначен workflow.`);
  return runWorkflowAndWait<TOutput>({ ...options, workflowId: resolved.descriptor.id, slot });
}

export { deleteWorkflowRun, listWorkflowRuns, readWorkflowRun, stopWorkflowRun } from "./runs.ts";
