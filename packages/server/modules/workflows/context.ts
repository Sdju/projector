import type {
  WorkflowAgentOptions,
  WorkflowAgentResult,
  WorkflowAskOptions,
  WorkflowContext,
  WorkflowLlmOptions,
  WorkflowLlmResult,
  WorkflowPendingQuestion,
  WorkflowShellOptions,
  WorkflowShellResult,
  WorkflowStepKind,
  WorkflowStepOptions,
  WorkflowStepRecord,
  WorkflowStepUsage,
} from "@ai-projector/core/modules/workflows/index.ts";
import { snapshotOfRole } from "@ai-projector/core/modules/agent-role/index.ts";
import { createWorktree, isFinished, jobDiff, startJob, waitForJob } from "../agent/index.ts";
import { readAgentRole } from "../agent-roles/index.ts";
import { generateProviderText, quietChatModel } from "../providers/index.ts";
import { recordTaskSpend } from "../spend/index.ts";
import {
  createFsApi,
  createGitApi,
  errorMessage,
  execFileAsync,
  MAX_BUFFER,
  truncatePreview,
  withTimeout,
} from "./context-io.ts";

const DEFAULT_SHELL_TIMEOUT_MS = 60_000;

export interface ContextHooks {
  runId: string;
  workflowId: string;
  projectId?: string;
  cwd?: string;
  signal: AbortSignal;
  checkpoints: ReadonlyMap<string, unknown>;
  onStepStart(step: WorkflowStepRecord): void;
  onStepUpdate(stepId: string, patch: Partial<WorkflowStepRecord>): void;
  onAsk(question: WorkflowPendingQuestion): Promise<string>;
}

export function createWorkflowContext(
  hooks: ContextHooks,
  scope?: { parentId?: string; branch?: string },
): WorkflowContext {
  const git = createGitApi(hooks.cwd, hooks.signal);
  const fs = createFsApi(hooks.cwd);
  let autoStepCounter = 0;

  const nextId = (prefix: string, explicit?: string): string => {
    if (explicit?.trim()) return explicit.trim();
    autoStepCounter += 1;
    return `${prefix}-${autoStepCounter}`;
  };

  const runTrackedStep = async <T>(
    id: string,
    label: string,
    kind: WorkflowStepKind,
    fn: (stepId: string) => Promise<T> | T,
    options?: { input?: unknown; retries?: number; timeoutMs?: number },
  ): Promise<T> => {
    if (hooks.signal.aborted) throw new Error("Запуск workflow остановлен.");
    const scopedId = scope?.branch ? `${scope.branch}/${id}` : id;

    if (hooks.checkpoints.has(scopedId)) {
      const cachedOutput = hooks.checkpoints.get(scopedId) as T;
      const now = Date.now();
      hooks.onStepStart({
        id: scopedId,
        label,
        kind,
        parentId: scope?.parentId,
        branch: scope?.branch,
        status: "done",
        startedAt: now,
        endedAt: now,
        output: truncatePreview(cachedOutput),
        cached: true,
      });
      return cachedOutput;
    }

    hooks.onStepStart({
      id: scopedId,
      label,
      kind,
      parentId: scope?.parentId,
      branch: scope?.branch,
      status: "running",
      startedAt: Date.now(),
      input: options?.input !== undefined ? truncatePreview(options.input) : undefined,
    });

    const maxAttempts = Math.max(1, (options?.retries ?? 0) + 1);
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const result = await withTimeout(
          Promise.resolve(fn(scopedId)),
          options?.timeoutMs,
          hooks.signal,
        );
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
  };

  return {
    runId: hooks.runId,
    workflowId: hooks.workflowId,
    projectId: hooks.projectId,
    cwd: hooks.cwd,
    signal: hooks.signal,
    git,
    fs,

    step<T>(id: string, fn: () => Promise<T> | T, options?: WorkflowStepOptions): Promise<T> {
      return runTrackedStep(id, options?.label ?? id, "step", () => fn(), options);
    },

    llm(options: WorkflowLlmOptions): Promise<WorkflowLlmResult> {
      const id = nextId("llm", options.id);
      const label = options.label ?? (options.role ? `LLM (${options.role})` : id);
      return runTrackedStep(
        id,
        label,
        "llm",
        async (stepId) => {
          const role = options.role ? await readAgentRole(options.role) : undefined;
          const selection = options.selection ?? role?.selection;
          const quiet = await quietChatModel(selection, options.preferDefaultModel ?? true);
          const result = await generateProviderText({
            model: quiet.model,
            system: options.system ?? role?.prompt,
            prompt: options.prompt,
            maxRetries: 0,
            maxOutputTokens: options.maxOutputTokens,
            temperature: options.temperature,
            abortSignal: hooks.signal,
          });
          recordTaskSpend(`workflow:${hooks.workflowId}`, result.usage, quiet.price, {
            provider: quiet.provider,
            model: quiet.name,
          });
          const usage: WorkflowStepUsage = {
            inputTokens: result.usage?.inputTokens,
            outputTokens: result.usage?.outputTokens,
            totalTokens: result.usage?.totalTokens,
            provider: quiet.provider,
            model: quiet.name,
          };
          hooks.onStepUpdate(stepId, { usage });
          return { text: result.text, provider: quiet.provider, model: quiet.name, usage };
        },
        { input: { role: options.role, prompt: options.prompt } },
      );
    },

    agent(options: WorkflowAgentOptions): Promise<WorkflowAgentResult> {
      const id = nextId("agent", options.id);
      const label = options.label ?? (options.role ? `Агент (${options.role})` : id);
      return runTrackedStep(
        id,
        label,
        "agent",
        async (stepId) => {
          if (!hooks.projectId || !hooks.cwd) {
            throw new Error("Шаг ctx.agent требует projectId и путь проекта.");
          }
          const resolvedRole = options.role
            ? await readAgentRole(options.role, hooks.projectId)
            : undefined;
          if (options.role && !resolvedRole) {
            throw new Error(`Неизвестная или недоверенная роль агента: "${options.role}".`);
          }
          const backend = options.backend ?? resolvedRole?.agent;
          if (!backend) {
            throw new Error("Шаг ctx.agent требует backend или chat-роль с выбранным агентом.");
          }
          const isolate = options.isolate ?? resolvedRole?.isolate ?? false;
          const wt = isolate ? await createWorktree(hooks.projectId, hooks.cwd) : undefined;
          const job = await startJob({
            projectId: hooks.projectId,
            cwd: wt?.cwd ?? hooks.cwd,
            worktree: wt ? { id: wt.id, branch: wt.branch } : undefined,
            backend,
            role: resolvedRole ? snapshotOfRole(resolvedRole) : undefined,
            task: options.task,
            selection: options.selection ?? resolvedRole?.selection,
            unattended: options.unattended,
            origin: `workflow:${hooks.runId}`,
          });
          hooks.onStepUpdate(stepId, { jobId: job.id });

          let current = job;
          while (!isFinished(current.status)) {
            if (hooks.signal.aborted) throw new Error("Запуск workflow остановлен.");
            hooks.onStepUpdate(stepId, {
              status: current.status === "needs-user" ? "needs-user" : "running",
            });
            const next = await waitForJob(job.id, current.rev, 30);
            if (!next) break;
            current = next.job;
          }

          if (current.status === "error" || current.status === "stopped") {
            throw new Error(
              current.error || `Задание агента завершилось со статусом ${current.status}`,
            );
          }

          const diffInfo = await jobDiff(job.id).catch(() => undefined);
          return {
            jobId: job.id,
            status: current.status,
            result: current.result ?? "",
            files: current.files ?? [],
            diff: diffInfo?.patch,
            stat: diffInfo?.stat,
            worktree: current.worktree,
          };
        },
        { input: { backend: options.backend, role: options.role, task: options.task } },
      );
    },

    async parallel<T extends Record<string, () => Promise<unknown>>>(
      branches: T,
      options?: { id?: string; label?: string },
    ): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
      const id = nextId("parallel", options?.id);
      const label = options?.label ?? `Параллельно (${Object.keys(branches).length})`;
      return runTrackedStep(id, label, "parallel", async (parentStepId) => {
        const entries = Object.entries(branches);
        const results = await Promise.all(
          entries.map(async ([branchName, fn]) => {
            const branchStepId = `${parentStepId}/${branchName}`;
            hooks.onStepStart({
              id: branchStepId,
              label: branchName,
              kind: "step",
              parentId: parentStepId,
              branch: branchName,
              status: "running",
              startedAt: Date.now(),
            });
            try {
              const value = await fn();
              hooks.onStepUpdate(branchStepId, {
                status: "done",
                endedAt: Date.now(),
                output: truncatePreview(value),
              });
              return [branchName, value] as const;
            } catch (error) {
              hooks.onStepUpdate(branchStepId, {
                status: "error",
                endedAt: Date.now(),
                error: errorMessage(error),
              });
              throw error;
            }
          }),
        );
        return Object.fromEntries(results) as { [K in keyof T]: Awaited<ReturnType<T[K]>> };
      });
    },

    ask(options: WorkflowAskOptions): Promise<string> {
      const id = nextId("ask", options.id);
      const label = options.label ?? "Запрос пользователю";
      return runTrackedStep(
        id,
        label,
        "ask",
        async (stepId) => {
          hooks.onStepUpdate(stepId, { status: "needs-user" });
          const answer = await hooks.onAsk({
            stepId,
            prompt: options.prompt,
            placeholder: options.placeholder,
            defaultValue: options.defaultValue,
            options: options.options,
            confirm: options.confirm,
            createdAt: Date.now(),
          });
          hooks.onStepUpdate(stepId, { status: "running" });
          return answer;
        },
        { input: { prompt: options.prompt } },
      );
    },

    async confirm(prompt: string, options?: { id?: string; label?: string }): Promise<boolean> {
      const answer = await this.ask({
        id: options?.id,
        label: options?.label ?? "Подтверждение",
        prompt,
        confirm: true,
        options: [
          { id: "yes", label: "Да" },
          { id: "no", label: "Нет" },
        ],
      });
      return answer === "yes" || answer === "true";
    },

    shell(
      command: string,
      args: string[] = [],
      options?: WorkflowShellOptions,
    ): Promise<WorkflowShellResult> {
      const id = nextId("shell", options?.id);
      const label = options?.label ?? `${command} ${args.join(" ")}`.trim();
      return runTrackedStep(
        id,
        label,
        "shell",
        async () => {
          const targetCwd = options?.cwd ?? hooks.cwd;
          try {
            const { stdout, stderr } = await execFileAsync(command, args, {
              cwd: targetCwd,
              maxBuffer: MAX_BUFFER,
              timeout: options?.timeoutMs ?? DEFAULT_SHELL_TIMEOUT_MS,
              signal: hooks.signal,
            });
            return { code: 0, stdout, stderr };
          } catch (error) {
            const details = error as { code?: number | string; stdout?: string; stderr?: string };
            const exitCode = typeof details.code === "number" ? details.code : 1;
            const result: WorkflowShellResult = {
              code: exitCode,
              stdout: String(details.stdout ?? ""),
              stderr: String(details.stderr ?? errorMessage(error)),
            };
            if (options?.allowFailure) return result;
            throw new Error(
              `Команда "${command}" завершилась с кодом ${exitCode}: ${result.stderr.trim() || result.stdout.trim()}`,
            );
          }
        },
        { input: { command, args } },
      );
    },
  };
}
