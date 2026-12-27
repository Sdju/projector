import {
  dedupeMessageChips,
  type MessagePart,
} from "@ai-projector/core/modules/agent-message/index.ts";
import {
  isWorkflowRunFinished,
  type WorkflowRun,
  type WorkflowRunControlRequest,
  type WorkflowStepExecutorOverride,
} from "@ai-projector/core/modules/workflows/index.ts";
import { hotState } from "../hot-state/index.ts";
import { HttpError } from "../http/index.ts";
import { assertCanvasRunOwner, checkCanvasAnswer, checkTaskBinding } from "./canvas-task.ts";
import { prepareCheckpoints } from "./checkpoints.ts";
import { withWorkflowIdempotency } from "./idempotency.ts";
import { resolveWorkflow } from "./loader.ts";
import {
  readRetainedWorkflowRun,
  scheduleWorkflowBroadcast,
  workflowRunState,
} from "./run-state.ts";
import { startWorkflow } from "./runner.ts";
import { resolveProjectCwd, stopWorkflowRun } from "./runs.ts";
import { readRunRecordWithCheckpoints, writeRunRecord } from "./store.ts";

const controllingRuns = hotState("projectorWorkflowControlling", () => new Set<string>());
const VALID_THINKING = new Set(["off", "on", "minimal", "low", "medium", "high", "max"]);

export function normalizeExecutorOverride(raw: unknown): WorkflowStepExecutorOverride {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpError(400, "Укажите параметры исполнителя.");
  }
  const src = raw as Record<string, unknown>;
  const out: WorkflowStepExecutorOverride = {};
  for (const key of ["role", "backend", "router", "provider", "model"] as const) {
    if (typeof src[key] === "string" && src[key].trim()) out[key] = src[key].trim();
  }
  if (typeof src.thinking === "string" && src.thinking.trim()) {
    const level = src.thinking.trim();
    if (!VALID_THINKING.has(level))
      throw new HttpError(400, `Неизвестный уровень thinking: ${level}`);
    out.thinking = level as WorkflowStepExecutorOverride["thinking"];
  }
  if (Object.keys(out).length === 0) {
    throw new HttpError(
      400,
      "Укажите хотя бы один параметр исполнителя (role, backend или model).",
    );
  }
  return out;
}

export function normalizeStepOverrides(
  raw: unknown,
): Record<string, WorkflowStepExecutorOverride> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpError(400, "stepOverrides должен быть объектом.");
  }
  const out: Record<string, WorkflowStepExecutorOverride> = {};
  for (const [stepId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (stepId.trim()) out[stepId.trim()] = normalizeExecutorOverride(value);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export async function answerWorkflowRun(
  id: string,
  value: string,
  rev?: number,
  binding?: { id: string; blockId: string },
  requestId?: string,
  parts?: MessagePart[],
): Promise<WorkflowRun> {
  return withWorkflowIdempotency(
    `answer:${id}`,
    requestId,
    { value, rev, binding, parts },
    async () => {
      const live = workflowRunState.active.get(id);
      if (!live) throw new HttpError(404, `Активный запуск workflow "${id}" не найден.`);
      if (rev !== undefined && live.run.rev !== rev)
        throw new HttpError(409, "Вопрос workflow изменился");
      if (!live.pendingAnswer) {
        throw new HttpError(409, `Запуск workflow "${id}" не ожидает ответа пользователя.`);
      }
      checkCanvasAnswer(live, binding, value, rev);
      const merged = dedupeMessageChips(live.run.parts, parts);
      if (merged.length) live.run.parts = merged;
      live.pendingAnswer.resolve(value);
      return live.run;
    },
  );
}

async function restartRun(
  run: WorkflowRun,
  live: ReturnType<typeof workflowRunState.active.get>,
  fromStepId?: string,
  overrides?: Record<string, WorkflowStepExecutorOverride>,
): Promise<WorkflowRun> {
  if (run.taskResolution) {
    throw new HttpError(
      409,
      "Изменения уже приняты или отклонены. Начните новую задачу на Canvas.",
    );
  }
  if (fromStepId !== undefined && typeof fromStepId !== "string") {
    throw new HttpError(400, "fromStepId должен быть строкой.");
  }
  const target = fromStepId?.trim() || undefined;
  if (target && !run.steps.some((step) => step.id === target)) {
    throw new HttpError(400, `Шаг «${target}» не найден в запуске.`);
  }
  if (live) {
    const loaded = await resolveWorkflow(run.workflowId, run.projectId);
    const cwd = await resolveProjectCwd(run.projectId, run.cwd);
    prepareCheckpoints(
      loaded,
      { workflowId: run.workflowId, projectId: run.projectId, fromStepId: target },
      cwd,
      run,
    );
    await checkTaskBinding(
      run,
      { workflowId: run.workflowId, projectId: run.projectId, fromStepId: target },
      run,
      true,
    );
    live.controller.abort();
    await live.done;
  }
  const merged =
    run.stepOverrides || overrides ? { ...run.stepOverrides, ...overrides } : undefined;
  return startWorkflow({
    workflowId: run.workflowId,
    projectId: run.projectId,
    input: run.input,
    ...(run.parts?.length ? { parts: run.parts } : {}),
    resumeFromRunId: run.id,
    fromStepId: target,
    stepOverrides: merged,
  });
}

export async function controlWorkflowRun(
  id: string,
  req: WorkflowRunControlRequest,
): Promise<WorkflowRun> {
  if (req.requestId !== undefined && typeof req.requestId !== "string") {
    throw new HttpError(400, "requestId должен быть строкой.");
  }
  if (req.rev !== undefined && (typeof req.rev !== "number" || !Number.isFinite(req.rev))) {
    throw new HttpError(400, "rev должен быть числом.");
  }
  if (
    req.canvas !== undefined &&
    (!req.canvas ||
      typeof req.canvas !== "object" ||
      typeof req.canvas.id !== "string" ||
      typeof req.canvas.blockId !== "string")
  ) {
    throw new HttpError(400, "Некорректная привязка canvas.");
  }
  const { requestId, ...payload } = req;
  return withWorkflowIdempotency(`${req.action}:${id}`, requestId, payload, async () => {
    if (controllingRuns.has(id)) {
      throw new HttpError(409, "Для этого запуска уже выполняется управляющая операция.");
    }
    controllingRuns.add(id);
    try {
      const live = workflowRunState.active.get(id);
      const run =
        live?.run ?? readRetainedWorkflowRun(id) ?? (await readRunRecordWithCheckpoints(id));
      if (!run) throw new HttpError(404, `Запуск workflow "${id}" не найден.`);
      if (req.canvas || run.canvas) assertCanvasRunOwner(run, req.canvas ?? run.canvas!);
      if (req.rev !== undefined && run.rev !== req.rev) {
        throw new HttpError(409, "Состояние запуска изменилось. Обновите данные.");
      }

      if (req.action === "stop") return stopWorkflowRun(id);

      if (req.action === "pause") {
        if (!live || isWorkflowRunFinished(run.status)) {
          throw new HttpError(409, "Нельзя поставить на паузу завершённый запуск.");
        }
        if (run.status !== "paused" && !run.pauseRequested) {
          run.pauseRequested = true;
          live.persist();
        }
        return run;
      }

      if (req.action === "resume") {
        if (live) {
          if (run.status === "paused") {
            run.status =
              run.pending || run.steps.some((step) => step.status === "needs-user")
                ? "needs-user"
                : "running";
            delete run.pauseRequested;
            live.persist();
            const waiters = [...live.pauseWaiters];
            live.pauseWaiters.clear();
            for (const wake of waiters) wake();
            return run;
          }
          if (run.pauseRequested) {
            delete run.pauseRequested;
            live.persist();
            return run;
          }
          throw new HttpError(409, "Запуск уже выполняется и не стоит на паузе.");
        }
        if (run.status !== "paused" && run.status !== "stopped" && run.status !== "error") {
          throw new HttpError(409, "Запуск нельзя продолжить в текущем состоянии.");
        }
        return restartRun(run, undefined);
      }

      if (req.action === "retry") {
        return restartRun(run, live, req.fromStepId, normalizeStepOverrides(req.stepOverrides));
      }

      if (req.action !== "change-executor") {
        throw new HttpError(400, "Неизвестное действие управления запуском.");
      }

      const stepId = typeof req.stepId === "string" ? req.stepId.trim() : "";
      if (!stepId) throw new HttpError(400, "Укажите stepId для смены исполнителя.");
      const existingStep = run.steps.find((step) => step.id === stepId);
      if (existingStep && existingStep.kind !== "agent" && existingStep.kind !== "llm") {
        throw new HttpError(400, "Смена исполнителя доступна только для шагов agent и llm.");
      }
      const executor = normalizeExecutorOverride(req.executor);
      if (run.status === "paused" && req.retry === false) {
        if (run.taskResolution) {
          throw new HttpError(
            409,
            "Изменения уже приняты или отклонены. Начните новую задачу на Canvas.",
          );
        }
        run.stepOverrides = { ...run.stepOverrides, [stepId]: executor };
        if (live) {
          live.persist();
        } else {
          run.rev += 1;
          await writeRunRecord(run);
          scheduleWorkflowBroadcast();
        }
        return run;
      }
      return restartRun(run, live, stepId, { [stepId]: executor });
    } finally {
      controllingRuns.delete(id);
    }
  });
}
