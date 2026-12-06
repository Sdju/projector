import { randomBytes } from "node:crypto";
import { realpath } from "node:fs/promises";
import {
  isWorkflowRunFinished,
  z,
  type StartWorkflowRequest,
  type WorkflowPendingQuestion,
  type WorkflowRun,
  type WorkflowRunStatus,
  type WorkflowRunSummary,
  type WorkflowSlotId,
  type WorkflowStepRecord,
} from "@ai-projector/core/modules/workflows/index.ts";
import { broadcastEvent } from "../events/index.ts";
import { HttpError } from "../http/index.ts";
import { loadProjects } from "../projects/index.ts";
import { createWorkflowContext } from "./context.ts";
import { resolveSlotWorkflow, resolveWorkflow } from "./loader.ts";
import {
  listRunRecords,
  pruneOldWorkflowRuns,
  readRunRecord,
  removeRunRecord,
  writeRunRecord,
} from "./store.ts";

interface ActiveWorkflowRun {
  run: WorkflowRun;
  controller: AbortController;
  done: Promise<WorkflowRun>;
  pendingAnswer?: {
    resolve: (value: string) => void;
    reject: (error: Error) => void;
  };
}

interface GlobalWorkflowState {
  active: Map<string, ActiveWorkflowRun>;
  broadcastTimer?: ReturnType<typeof setTimeout>;
}

const state: GlobalWorkflowState = (() => {
  const key = "projectorWorkflowRuns";
  const host = globalThis as Record<string, unknown>;
  if (!host[key]) {
    host[key] = { active: new Map<string, ActiveWorkflowRun>() } satisfies GlobalWorkflowState;
  }
  return host[key] as GlobalWorkflowState;
})();

function scheduleBroadcast(): void {
  if (state.broadcastTimer) return;
  state.broadcastTimer = setTimeout(() => {
    state.broadcastTimer = undefined;
    broadcastEvent("workflows-changed", { at: Date.now() });
  }, 150);
}

async function resolveProjectCwd(
  projectId?: string,
  explicitCwd?: string,
): Promise<string | undefined> {
  if (explicitCwd) return realpath(explicitCwd);
  if (!projectId) return undefined;
  const projects = await loadProjects();
  const project = projects.find((item) => item.id === projectId);
  if (!project) throw new HttpError(404, `Проект "${projectId}" не найден.`);
  return realpath(project.path);
}

async function buildCheckpointMap(
  resumeFromRunId?: string,
  fromStepId?: string,
): Promise<Map<string, unknown>> {
  const checkpoints = new Map<string, unknown>();
  if (!resumeFromRunId) return checkpoints;
  const previous = await readRunRecord(resumeFromRunId);
  if (!previous) throw new HttpError(404, `Запуск "${resumeFromRunId}" не найден.`);
  for (const step of previous.steps) {
    if (fromStepId && step.id === fromStepId) break;
    if (step.status === "done") {
      checkpoints.set(step.id, step.output);
    }
  }
  return checkpoints;
}

const MAX_WORKFLOW_CALL_DEPTH = 10;

export interface StartWorkflowOptions extends StartWorkflowRequest {
  cwd?: string;
  slot?: WorkflowSlotId;
  signal?: AbortSignal;
  parentRunId?: string;
  parentStepId?: string;
  callStack?: readonly string[];
  onStatusChange?: (status: WorkflowRunStatus) => void;
}

export async function startWorkflow(options: StartWorkflowOptions): Promise<WorkflowRun> {
  const loaded = await resolveWorkflow(options.workflowId, options.projectId);
  const definition = loaded.definition!;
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
  const checkpoints = await buildCheckpointMap(options.resumeFromRunId, options.fromStepId);

  let parsedInput = options.input;
  try {
    if (definition.input) parsedInput = definition.input.parse(options.input);
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    const issues = error.issues.map((issue) => {
      const path = issue.path.map(String).join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    });
    throw new HttpError(400, issues.join("\n"));
  }
  const id = randomBytes(6).toString("hex");
  const now = Date.now();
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
    steps: [],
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

  let lastNotifiedStatus: WorkflowRunStatus = run.status;
  let persistChain = writeRunRecord(run).catch(() => undefined);
  const persist = () => {
    run.rev += 1;
    if (run.status !== lastNotifiedStatus) {
      lastNotifiedStatus = run.status;
      options.onStatusChange?.(run.status);
    }
    persistChain = persistChain.then(() => writeRunRecord(run).catch(() => undefined));
    scheduleBroadcast();
  };

  const entry: ActiveWorkflowRun = {
    run,
    controller,
    done: Promise.resolve(run),
  };

  const ctx = createWorkflowContext({
    runId: id,
    workflowId: definition.id,
    projectId: options.projectId,
    cwd,
    signal: controller.signal,
    checkpoints,
    onStepStart(step: WorkflowStepRecord) {
      run.steps.push(step);
      persist();
    },
    onStepUpdate(stepId: string, patch: Partial<WorkflowStepRecord>) {
      const target = run.steps.find((item) => item.id === stepId);
      if (!target) return;
      Object.assign(target, patch);
      if (patch.status === "needs-user") {
        run.status = "needs-user";
      } else if (
        run.status === "needs-user" &&
        patch.status === "running" &&
        !run.pending &&
        !run.steps.some((item) => item.status === "needs-user")
      ) {
        run.status = "running";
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

      const activeChild = state.active.get(child.id);
      const finalChild = activeChild
        ? await activeChild.done
        : ((await readRunRecord(child.id)) ?? child);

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
      run.pending = question;
      run.status = "needs-user";
      persist();
      return new Promise<string>((resolveAnswer, rejectAnswer) => {
        const onAbort = () => {
          entry.pendingAnswer = undefined;
          run.pending = undefined;
          rejectAnswer(new Error("Запуск workflow остановлен."));
        };
        controller.signal.addEventListener("abort", onAbort, { once: true });
        entry.pendingAnswer = {
          resolve(value: string) {
            controller.signal.removeEventListener("abort", onAbort);
            entry.pendingAnswer = undefined;
            run.pending = undefined;
            run.status = "running";
            persist();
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
    try {
      const rawOutput = await definition.run(ctx, parsedInput);
      const output = definition.output ? definition.output.parse(rawOutput) : rawOutput;
      run.output = output;
      run.status = controller.signal.aborted ? "stopped" : "done";
      run.endedAt = Date.now();
    } catch (error) {
      run.status = controller.signal.aborted ? "stopped" : "error";
      run.error = error instanceof Error ? error.message : String(error);
      run.endedAt = Date.now();
    } finally {
      run.pending = undefined;
      persist();
      await persistChain;
      state.active.delete(id);
      void pruneOldWorkflowRuns();
    }
    return run;
  })();

  state.active.set(id, entry);
  scheduleBroadcast();
  return run;
}

export async function runWorkflowAndWait<TOutput = unknown>(
  options: StartWorkflowOptions,
): Promise<{ run: WorkflowRun; output: TOutput }> {
  const started = await startWorkflow(options);
  const active = state.active.get(started.id);
  const finalRun = active ? await active.done : ((await readRunRecord(started.id)) ?? started);
  if (finalRun.status === "error") {
    throw new HttpError(500, finalRun.error || "Ошибка выполнения workflow");
  }
  if (finalRun.status === "stopped") {
    throw new HttpError(499, "Запуск workflow остановлен");
  }
  return { run: finalRun, output: finalRun.output as TOutput };
}

export async function runSlotWorkflow<TOutput = unknown>(
  slot: WorkflowSlotId,
  options: {
    projectId?: string;
    cwd?: string;
    input?: unknown;
    signal?: AbortSignal;
  },
): Promise<{ run: WorkflowRun; output: TOutput }> {
  const resolved = await resolveSlotWorkflow(slot, options.projectId);
  if (!resolved) {
    throw new HttpError(404, `Для слота "${slot}" не назначен workflow.`);
  }
  return runWorkflowAndWait<TOutput>({
    workflowId: resolved.descriptor.id,
    projectId: options.projectId,
    cwd: options.cwd,
    slot,
    input: options.input,
    signal: options.signal,
  });
}

export async function readWorkflowRun(id: string): Promise<WorkflowRun | undefined> {
  const live = state.active.get(id);
  if (live) return live.run;
  return readRunRecord(id);
}

export async function listWorkflowRuns(filter?: {
  projectId?: string;
  workflowId?: string;
}): Promise<WorkflowRunSummary[]> {
  return listRunRecords(filter);
}

export async function stopWorkflowRun(id: string): Promise<WorkflowRun> {
  const live = state.active.get(id);
  if (!live) {
    const stored = await readRunRecord(id);
    if (!stored) throw new HttpError(404, `Запуск workflow "${id}" не найден.`);
    return stored;
  }
  live.controller.abort();
  return live.done;
}

export async function answerWorkflowRun(id: string, value: string): Promise<WorkflowRun> {
  const live = state.active.get(id);
  if (!live) throw new HttpError(404, `Активный запуск workflow "${id}" не найден.`);
  if (!live.pendingAnswer) {
    throw new HttpError(409, `Запуск workflow "${id}" не ожидает ответа пользователя.`);
  }
  live.pendingAnswer.resolve(value);
  return live.run;
}

export async function deleteWorkflowRun(id: string): Promise<void> {
  if (state.active.has(id)) {
    throw new HttpError(409, "Нельзя удалить выполняющийся запуск workflow.");
  }
  const existing = await readRunRecord(id);
  if (!existing) throw new HttpError(404, `Запуск workflow "${id}" не найден.`);
  if (!isWorkflowRunFinished(existing.status)) {
    throw new HttpError(409, "Нельзя удалить незавершённый запуск workflow.");
  }
  await removeRunRecord(id);
  scheduleBroadcast();
}
