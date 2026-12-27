import { handlePendingCard } from "./agent-requests.ts";
import type { createCanvasTask } from "./canvas-task.ts";
import { applyExecutorOverride, mergeWorkflowSelection } from "./selection.ts";
export { mergeWorkflowSelection } from "./selection.ts";
import {
  referencedMessageParts,
  sanitizeMessageParts,
  type MessagePart,
} from "@ai-projector/core/modules/agent-message/index.ts";
import {
  WorkflowAgentError,
  type WorkflowAgentFailure,
  type WorkflowAgentFailureClass,
  type WorkflowAgentOptions,
  type WorkflowAgentResult,
  type WorkflowAgentRetryOptions,
  type WorkflowStepAttempt,
  type WorkflowStepExecutorOverride,
  type WorkflowStepRecord,
} from "@ai-projector/core/modules/workflows/index.ts";
import { snapshotOfRole } from "@ai-projector/core/modules/agent-role/index.ts";
import {
  createWorktree,
  followUpJob,
  isFinished,
  jobDiff,
  startJob,
  stopJob,
  waitForJob,
  worktreeDiff,
  type AgentJob,
} from "../agent/index.ts";
import { globalChatRoleByName, readAgentRole } from "../agent-roles/index.ts";
import { resolveOptionalRoute } from "../agent-routers/index.ts";

export interface AgentStepEnv {
  task?: ReturnType<typeof createCanvasTask>;
  runId: string;
  projectId?: string;
  cwd?: string;
  signal: AbortSignal;
  runParts?: () => readonly MessagePart[] | undefined;
  stepOverrides?(): Record<string, WorkflowStepExecutorOverride> | undefined;
  onStepUpdate(stepId: string, patch: Partial<WorkflowStepRecord>): void;
}

const DEFAULT_RETRY_DELAY_MS = 500;
const DEFAULT_MAX_RETRY_DELAY_MS = 30_000;
const MAX_RETRY_ATTEMPTS = 10;

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Запуск workflow остановлен."));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Запуск workflow остановлен."));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function normalizeRetry(retry: WorkflowAgentOptions["retry"]): Required<
  Pick<WorkflowAgentRetryOptions, "attempts" | "delayMs" | "maxDelayMs" | "retryableOnly">
> & {
  on?: WorkflowAgentFailureClass[];
} {
  const cfg: Partial<WorkflowAgentRetryOptions> =
    typeof retry === "number" ? { attempts: retry } : (retry ?? {});
  return {
    attempts: Math.max(1, Math.min(MAX_RETRY_ATTEMPTS, Math.floor(cfg.attempts || 1))),
    delayMs: Math.max(0, cfg.delayMs ?? DEFAULT_RETRY_DELAY_MS),
    maxDelayMs: Math.max(0, cfg.maxDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS),
    retryableOnly: cfg.retryableOnly !== false,
    on: cfg.on,
  };
}

function toWorkflowFailure(job: AgentJob): WorkflowAgentFailure | undefined {
  if (!job.failure) return undefined;
  return {
    class: job.failure.class,
    message: job.failure.message,
    ...(job.failure.code ? { code: job.failure.code } : {}),
    ...(job.failure.retryable !== undefined ? { retryable: job.failure.retryable } : {}),
    ...(job.failure.resetAt !== undefined ? { resetAt: job.failure.resetAt } : {}),
  };
}

function shouldRetryFailure(
  failure: WorkflowAgentFailure | undefined,
  policy: ReturnType<typeof normalizeRetry>,
): boolean {
  if (policy.on?.length) {
    return Boolean(failure && policy.on.includes(failure.class));
  }
  if (policy.retryableOnly && failure?.retryable === false) {
    return false;
  }
  return true;
}

function computeRetryDelay(
  failure: WorkflowAgentFailure | undefined,
  policy: ReturnType<typeof normalizeRetry>,
): number {
  if (failure?.resetAt && failure.resetAt > Date.now()) {
    const untilReset = failure.resetAt - Date.now();
    if (untilReset <= policy.maxDelayMs) return untilReset;
  }
  return policy.delayMs;
}

async function launchAttempt(
  env: AgentStepEnv,
  options: WorkflowAgentOptions,
): Promise<{
  job: AgentJob;
  backend: string;
  selection: Record<string, string> | undefined;
  continued: boolean;
}> {
  if (env.task && options.continueJobId)
    throw new Error("Задача Canvas требует нового задания в общей копии");
  const continued = Boolean(options.continueJobId?.trim());
  const parts = referencedMessageParts(
    options.task,
    env.runParts?.(),
    sanitizeMessageParts(options.parts),
  );
  if (continued) {
    const targetJobId = options.continueJobId!.trim();
    const resumed = await followUpJob(targetJobId, options.task, parts);
    if (!resumed) {
      throw new Error(`Не найдено задание агента для продолжения: "${targetJobId}".`);
    }
    return {
      job: resumed,
      backend: resumed.backend,
      selection: resumed.selection,
      continued: true,
    };
  }

  if (!env.projectId || !env.cwd) {
    throw new Error("Шаг ctx.agent требует projectId и путь проекта.");
  }
  const resolvedRole = options.role
    ? await readAgentRole(options.role, env.projectId)
    : options.roleName
      ? await globalChatRoleByName(options.roleName)
      : undefined;
  if (options.role && !resolvedRole) {
    throw new Error(`Неизвестная или недоверенная роль агента: "${options.role}".`);
  }
  const routed = options.backend
    ? undefined
    : await resolveOptionalRoute(options.router ?? resolvedRole?.routerId, {
        message: options.task,
        ...(parts?.length ? { parts } : {}),
        roleId: resolvedRole?.id,
        projectId: env.projectId,
      });
  const backend = options.backend ?? routed?.backend ?? resolvedRole?.agent;
  if (!backend)
    throw new Error("Шаг ctx.agent требует backend, router или chat-роль с выбранным агентом.");
  const defaults = routed?.selection ?? resolvedRole?.selection;
  const selection = mergeWorkflowSelection(backend, defaults, options);
  const role = resolvedRole ? snapshotOfRole(resolvedRole) : undefined;
  if (role && (routed || options.backend)) {
    delete role.routerId;
    role.selection = selection ?? {};
  }
  const isolate = options.isolate ?? resolvedRole?.isolate ?? false;
  const wt = env.task
    ? await env.task.copy()
    : isolate
      ? await createWorktree(env.projectId, env.cwd)
      : undefined;
  const job = await startJob({
    projectId: env.projectId,
    cwd: wt?.cwd ?? env.cwd,
    worktree: wt ? { id: wt.id, branch: wt.branch } : undefined,
    backend,
    role,
    task: options.task,
    ...(parts?.length ? { parts } : {}),
    sessionId: options.sessionId,
    selection,
    canvasTask: env.task?.binding,
    unattended: env.task ? false : options.unattended,
    origin: `workflow:${env.runId}`,
  });
  return { job, backend, selection, continued: false };
}

export async function executeAgentStep(
  env: AgentStepEnv,
  stepId: string,
  rawOptions: WorkflowAgentOptions,
): Promise<WorkflowAgentResult> {
  const options = applyExecutorOverride(rawOptions, env.stepOverrides?.()?.[stepId]);
  const retryPolicy = normalizeRetry(options.retry);
  const attempts: WorkflowStepAttempt[] = [];
  let attempt = 0;

  while (true) {
    attempt += 1;
    if (env.signal.aborted) throw new Error("Запуск workflow остановлен.");

    const attemptRecord: WorkflowStepAttempt = {
      id: `${stepId}#${attempt}`,
      startedAt: Date.now(),
      status: "running",
      ...(attempt > 1 ? { retryOfAttemptId: `${stepId}#${attempt - 1}` } : {}),
    };
    attempts.push(attemptRecord);

    let launched: Awaited<ReturnType<typeof launchAttempt>>;
    try {
      launched = await launchAttempt(env, options);
    } catch (error) {
      attemptRecord.endedAt = Date.now();
      attemptRecord.status = "error";
      attemptRecord.error = error instanceof Error ? error.message : String(error);
      env.onStepUpdate(stepId, { attempts: attempts.map((item) => ({ ...item })) });
      throw error;
    }
    const { job, backend, selection, continued } = launched;
    let lastRev = -1;
    const publish = (current: AgentJob) => {
      if (lastRev === current.rev) return;
      lastRev = current.rev;
      const chosen = current.selection ?? selection;
      const [provider, ...model] = chosen?.provider?.split(":") ?? [];
      const resolvedModel = chosen?.model || model.join(":") || undefined;
      const resolvedRole = current.role?.displayName || current.role?.name || options.role;
      const usage = {
        provider: provider || backend,
        model: resolvedModel,
        thinking: chosen?.thinking ?? chosen?.effort,
        ...current.usage,
      };
      attemptRecord.jobId = current.id;
      if (isFinished(current.status)) {
        attemptRecord.endedAt = Date.now();
        attemptRecord.status = current.status === "done" ? "done" : "error";
        if (current.status !== "done") {
          attemptRecord.error =
            current.error ||
            toWorkflowFailure(current)?.message ||
            `Задание агента завершилось со статусом ${current.status}`;
        }
      } else {
        attemptRecord.status = current.status === "needs-user" ? "needs-user" : "running";
      }
      attemptRecord.executor = {
        role: resolvedRole,
        backend,
        provider: provider || backend,
        model: resolvedModel,
      };
      attemptRecord.usage = usage;
      env.onStepUpdate(stepId, {
        jobId: current.id,
        status: current.status === "needs-user" ? "needs-user" : "running",
        agent: {
          backend,
          role: resolvedRole,
          operation: current.pending[0]?.title || current.operation,
          files: current.files,
          sessionCost: current.sessionCost,
        },
        usage,
        attempts: attempts.map((item) => ({ ...item })),
      });
    };

    const cancel = () => {
      void stopJob(job.id).catch(() => {});
    };
    env.signal.addEventListener("abort", cancel, { once: true });
    let current = job;
    try {
      const seenPendingIds = new Set<string>();
      while (true) {
        publish(current);
        if (isFinished(current.status)) break;
        if (env.signal.aborted) {
          void stopJob(job.id).catch(() => {});
          throw new Error("Запуск workflow остановлен.");
        }

        let autoAnswered = false;
        for (const card of current.pending) {
          if (seenPendingIds.has(card.id)) continue;
          seenPendingIds.add(card.id);
          const handle = () => handlePendingCard(job.id, card, options, env.task);
          const updated = await (env.task
            ? env.task.requests.run({ jobId: job.id, id: card.id, judge: card.judge }, handle)
            : handle());
          if (!updated && env.task)
            throw new Error("Обработайте запрос агента через ctx.ask или ctx.confirm на Canvas");
          if (updated) {
            current = updated;
            autoAnswered = true;
          }
        }
        if (autoAnswered) continue;

        const next = await waitForJob(job.id, current.rev, 30);
        if (!next) break;
        current = next.job;
      }
    } catch (error) {
      if (env.task) await stopJob(job.id);
      throw error;
    } finally {
      env.signal.removeEventListener("abort", cancel);
    }
    const diff = () =>
      (env.task && current.worktree && env.projectId && env.cwd
        ? worktreeDiff(env.projectId, current.worktree.id, env.cwd)
        : jobDiff(current.cwd, undefined, current.base, current.dirty)
      ).catch(() => undefined);
    const failure = toWorkflowFailure(current);
    if (current.status === "error" && attempt < retryPolicy.attempts) {
      if (shouldRetryFailure(failure, retryPolicy)) {
        const delayMs = computeRetryDelay(failure, retryPolicy);
        await sleepAbortable(delayMs, env.signal);
        continue;
      }
    }

    if (current.status === "error" || current.status === "stopped") {
      const message =
        current.error ||
        failure?.message ||
        `Задание агента завершилось со статусом ${current.status}`;
      if (options.allowFailure) {
        const diffInfo = await diff();
        return {
          jobId: job.id,
          ...(current.sessionId ? { sessionId: current.sessionId } : {}),
          continued,
          status: current.status,
          result: current.result ?? "",
          files: current.files ?? [],
          diff: diffInfo?.patch,
          stat: diffInfo?.stat,
          worktree: current.worktree,
          error: message,
          ...(failure ? { failure } : {}),
          attempts: attempt,
        };
      }
      throw new WorkflowAgentError(message, {
        jobId: job.id,
        sessionId: current.sessionId,
        status: current.status,
        failure,
        attempts: attempt,
      });
    }

    const diffInfo = await diff();
    return {
      jobId: job.id,
      ...(current.sessionId ? { sessionId: current.sessionId } : {}),
      continued,
      status: current.status,
      result: current.result ?? "",
      files: current.files ?? [],
      diff: diffInfo?.patch,
      stat: diffInfo?.stat,
      worktree: current.worktree,
      attempts: attempt,
    };
  }
}
