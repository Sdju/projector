import {
  WorkflowAgentError,
  type WorkflowAgentFailure,
  type WorkflowAgentFailureClass,
  type WorkflowAgentOptions,
  type WorkflowAgentPermissionRequest,
  type WorkflowAgentQuestionRequest,
  type WorkflowAgentResult,
  type WorkflowAgentRetryOptions,
  type WorkflowStepRecord,
} from "@ai-projector/core/modules/workflows/index.ts";
import { snapshotOfRole } from "@ai-projector/core/modules/agent-role/index.ts";
import {
  answerJob,
  createWorktree,
  followUpJob,
  isFinished,
  jobDiff,
  startJob,
  stopJob,
  waitForJob,
  type AgentJob,
  type JobPending,
} from "../agent/index.ts";
import { readAgentRole } from "../agent-roles/index.ts";
import { resolveOptionalRoute } from "../agent-routers/index.ts";

export interface AgentStepEnv {
  runId: string;
  projectId?: string;
  cwd?: string;
  signal: AbortSignal;
  onStepUpdate(stepId: string, patch: Partial<WorkflowStepRecord>): void;
}

const DEFAULT_RETRY_DELAY_MS = 500;
const DEFAULT_MAX_RETRY_DELAY_MS = 30_000;
const MAX_RETRY_ATTEMPTS = 10;

export function mergeWorkflowSelection(
  backend: string | undefined,
  roleSelection: Record<string, string> | undefined,
  overrides: {
    provider?: string;
    model?: string;
    thinking?: string;
    thinkingBudget?: number;
    selection?: Record<string, string>;
  },
): Record<string, string> | undefined {
  const merged: Record<string, string> = { ...roleSelection };
  if (overrides.provider) {
    merged.provider =
      overrides.model && !overrides.provider.includes(":")
        ? `${overrides.provider}:${overrides.model}`
        : overrides.provider;
  }
  if (overrides.model) {
    merged.model = overrides.model;
    if ((!backend || backend === "projector") && merged.provider) {
      const [providerId] = merged.provider.split(":");
      if (providerId) merged.provider = `${providerId}:${overrides.model}`;
    }
  }
  if (overrides.thinking) {
    merged.thinking = overrides.thinking;
    if (backend && backend !== "projector" && !overrides.selection?.effort) {
      merged.effort = overrides.thinking;
    }
  }
  if (overrides.thinkingBudget !== undefined) {
    merged.thinkingBudget = String(overrides.thinkingBudget);
  }
  if (overrides.selection) {
    Object.assign(merged, overrides.selection);
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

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
  if (typeof retry === "number") {
    return {
      attempts: Math.max(1, Math.min(MAX_RETRY_ATTEMPTS, Math.floor(retry))),
      delayMs: DEFAULT_RETRY_DELAY_MS,
      maxDelayMs: DEFAULT_MAX_RETRY_DELAY_MS,
      retryableOnly: true,
    };
  }
  if (!retry) {
    return {
      attempts: 1,
      delayMs: DEFAULT_RETRY_DELAY_MS,
      maxDelayMs: DEFAULT_MAX_RETRY_DELAY_MS,
      retryableOnly: true,
    };
  }
  return {
    attempts: Math.max(1, Math.min(MAX_RETRY_ATTEMPTS, Math.floor(retry.attempts || 1))),
    delayMs: Math.max(0, retry.delayMs ?? DEFAULT_RETRY_DELAY_MS),
    maxDelayMs: Math.max(0, retry.maxDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS),
    retryableOnly: retry.retryableOnly !== false,
    on: retry.on,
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

async function handlePendingCard(
  jobId: string,
  card: JobPending,
  options: WorkflowAgentOptions,
): Promise<AgentJob | undefined> {
  if (card.kind === "question") {
    const handler = options.onQuestion;
    if (!handler || handler === "user") return undefined;
    if (handler === "skip") {
      return answerJob(jobId, { request: card.id, answers: null });
    }
    const req: WorkflowAgentQuestionRequest = {
      id: card.id,
      title: card.title,
      questions: card.questions ?? [],
      ...(card.custom !== undefined ? { custom: card.custom } : {}),
    };
    const decision = await handler(req);
    if (decision === undefined) return undefined;
    if (decision === null) {
      return answerJob(jobId, { request: card.id, answers: null });
    }
    if (typeof decision === "string") {
      return answerJob(jobId, { request: card.id, text: decision });
    }
    return answerJob(jobId, { request: card.id, answers: decision.answers });
  }

  if (card.kind === "permission") {
    const handler = options.onPermission;
    if (!handler || handler === "user") return undefined;
    if (handler === "allow") {
      return answerJob(jobId, { request: card.id, allow: true });
    }
    if (handler === "deny") {
      return answerJob(jobId, { request: card.id, allow: false });
    }
    const req: WorkflowAgentPermissionRequest = {
      id: card.id,
      title: card.title,
      ...(card.tool ? { tool: card.tool } : {}),
      ...(card.detail ? { detail: card.detail } : {}),
      ...(card.persistent !== undefined ? { persistent: card.persistent } : {}),
      ...(card.judge !== undefined ? { judge: card.judge } : {}),
    };
    const decision = await handler(req);
    if (decision === undefined) return undefined;
    if (typeof decision === "boolean") {
      return answerJob(jobId, { request: card.id, allow: decision });
    }
    return answerJob(jobId, {
      request: card.id,
      allow: decision.allow,
      always: decision.always,
    });
  }

  return undefined;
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
  const continued = Boolean(options.continueJobId?.trim());
  if (continued) {
    const targetJobId = options.continueJobId!.trim();
    const resumed = await followUpJob(targetJobId, options.task);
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
  const resolvedRole = options.role ? await readAgentRole(options.role, env.projectId) : undefined;
  if (options.role && !resolvedRole) {
    throw new Error(`Неизвестная или недоверенная роль агента: "${options.role}".`);
  }
  const routed = options.backend
    ? undefined
    : await resolveOptionalRoute(options.router ?? resolvedRole?.routerId, {
        message: options.task,
        roleId: resolvedRole?.id,
        projectId: env.projectId,
      });
  const backend = options.backend ?? routed?.backend ?? resolvedRole?.agent;
  if (!backend)
    throw new Error("Шаг ctx.agent требует backend, router или chat-роль с выбранным агентом.");
  const selection = mergeWorkflowSelection(
    backend,
    { ...resolvedRole?.selection, ...routed?.selection },
    options,
  );
  const isolate = options.isolate ?? resolvedRole?.isolate ?? false;
  const wt = isolate ? await createWorktree(env.projectId, env.cwd) : undefined;
  const job = await startJob({
    projectId: env.projectId,
    cwd: wt?.cwd ?? env.cwd,
    worktree: wt ? { id: wt.id, branch: wt.branch } : undefined,
    backend,
    role: resolvedRole ? snapshotOfRole(resolvedRole) : undefined,
    task: options.task,
    sessionId: options.sessionId,
    selection,
    unattended: options.unattended,
    origin: `workflow:${env.runId}`,
  });
  return { job, backend, selection, continued: false };
}

export async function executeAgentStep(
  env: AgentStepEnv,
  stepId: string,
  options: WorkflowAgentOptions,
): Promise<WorkflowAgentResult> {
  const retryPolicy = normalizeRetry(options.retry);
  let attempt = 0;

  while (true) {
    attempt += 1;
    if (env.signal.aborted) throw new Error("Запуск workflow остановлен.");

    const { job, backend, selection, continued } = await launchAttempt(env, options);
    const selectedModel = selection?.model ?? selection?.provider?.split(":").slice(1).join(":");
    const selectedThinking = selection?.thinking ?? selection?.effort;
    env.onStepUpdate(stepId, {
      jobId: job.id,
      status: "running",
      ...(selectedModel || selectedThinking
        ? {
            usage: {
              provider: selection?.provider?.split(":")[0] || backend,
              ...(selectedModel ? { model: selectedModel } : {}),
              ...(selectedThinking ? { thinking: selectedThinking } : {}),
            },
          }
        : {}),
    });

    let current = job;
    const seenPendingIds = new Set<string>();
    while (!isFinished(current.status)) {
      if (env.signal.aborted) {
        void stopJob(job.id).catch(() => {});
        throw new Error("Запуск workflow остановлен.");
      }

      let autoAnswered = false;
      if (current.pending.length > 0) {
        for (const card of [...current.pending]) {
          if (seenPendingIds.has(card.id)) continue;
          seenPendingIds.add(card.id);
          const updated = await handlePendingCard(job.id, card, options);
          if (updated) {
            current = updated;
            autoAnswered = true;
          }
        }
      }
      if (autoAnswered) continue;

      env.onStepUpdate(stepId, {
        status: current.status === "needs-user" ? "needs-user" : "running",
      });
      const next = await waitForJob(job.id, current.rev, 30);
      if (!next) break;
      current = next.job;
    }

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
        const diffInfo = await jobDiff(job.id).catch(() => undefined);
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

    const diffInfo = await jobDiff(job.id).catch(() => undefined);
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
