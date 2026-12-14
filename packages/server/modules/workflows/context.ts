import type {
  DecisionQuestions,
  WorkflowAgentOptions,
  WorkflowAgentResult,
  WorkflowAskOptions,
  WorkflowCallOptions,
  WorkflowContext,
  WorkflowDagNode,
  WorkflowDagOptions,
  WorkflowDecideOptions,
  WorkflowDecideResult,
  WorkflowLlmOptions,
  WorkflowLlmResult,
  WorkflowLoopOptions,
  WorkflowLoopResult,
  WorkflowPendingQuestion,
  WorkflowShellOptions,
  WorkflowShellResult,
  WorkflowSlotId,
  WorkflowStepKind,
  WorkflowStepOptions,
  WorkflowStepRecord,
} from "@ai-projector/core/modules/workflows/index.ts";
import { executeAgentStep } from "./context-agent.ts";
import { executeDag, executeLoop, executeParallel } from "./context-dag.ts";
import { decisionStepMeta, executeDecisionStep } from "./context-decision.ts";
import { executeLlmStep } from "./context-llm.ts";
import {
  createFsApi,
  createGitApi,
  errorMessage,
  runShellCommand,
  truncatePreview,
  withTimeout,
} from "./context-io.ts";

export interface SubWorkflowCallRequest {
  workflowId?: string;
  slot?: WorkflowSlotId;
  input?: unknown;
  projectId?: string;
  cwd?: string;
  signal: AbortSignal;
  parentStepId: string;
  onStarted(childRun: { id: string; workflowId: string; workflowTitle: string }): void;
  onStatusChange(status: "running" | "needs-user"): void;
}

export interface ContextHooks {
  canvas?: WorkflowContext["canvas"];
  runId: string;
  workflowId: string;
  projectId?: string;
  cwd?: string;
  signal: AbortSignal;
  checkpoints: ReadonlyMap<string, unknown>;
  onStepStart(step: WorkflowStepRecord): void;
  onStepUpdate(stepId: string, patch: Partial<WorkflowStepRecord>): void;
  onAsk(question: WorkflowPendingQuestion): Promise<string>;
  onRunSubWorkflow(
    request: SubWorkflowCallRequest,
  ): Promise<{ runId: string; workflowId: string; output: unknown }>;
}

export function createWorkflowContext(
  hooks: ContextHooks,
  scope?: { parentId?: string; branch?: string },
): WorkflowContext {
  const git = createGitApi(hooks.cwd, hooks.signal);
  const fs = createFsApi(hooks.cwd);
  let autoStepCounter = 0;
  let lastScopedStepId: string | undefined;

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
    options?: { input?: unknown; retries?: number; timeoutMs?: number; after?: string[] },
  ): Promise<T> => {
    if (hooks.signal.aborted) throw new Error("Запуск workflow остановлен.");
    const scopedId = scope?.branch ? `${scope.branch}/${id}` : id;
    const dependsOn = options?.after?.length
      ? [...options.after]
      : scope?.parentId && lastScopedStepId
        ? [lastScopedStepId]
        : undefined;
    if (scope?.parentId) lastScopedStepId = scopedId;

    if (hooks.checkpoints.has(scopedId)) {
      const cachedOutput = hooks.checkpoints.get(scopedId) as T;
      const now = Date.now();
      hooks.onStepStart({
        id: scopedId,
        label,
        kind,
        parentId: scope?.parentId,
        branch: scope?.branch,
        dependsOn,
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
      dependsOn,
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

  const branchHelpers = {
    signal: hooks.signal,
    onStepStart: (step: WorkflowStepRecord) => hooks.onStepStart(step),
    onStepUpdate: (stepId: string, patch: Partial<WorkflowStepRecord>) =>
      hooks.onStepUpdate(stepId, patch),
    createScopedContext: (parentId: string, branch: string) =>
      createWorkflowContext(hooks, { parentId, branch }),
  };

  return {
    canvas: hooks.canvas,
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
      return runTrackedStep(id, label, "llm", (stepId) => executeLlmStep(hooks, stepId, options), {
        input: {
          role: options.role,
          provider: options.provider,
          model: options.model,
          thinking: options.thinking,
          prompt: options.prompt,
        },
        after: options.after,
      });
    },

    decide<Q extends DecisionQuestions>(
      options: WorkflowDecideOptions<Q>,
    ): Promise<WorkflowDecideResult<Q>> {
      const id = nextId("decision", options.id);
      const { label, input } = decisionStepMeta(options);
      return runTrackedStep(
        id,
        label,
        "decision",
        (stepId) => executeDecisionStep(hooks, stepId, options),
        { input, after: options.after },
      );
    },

    agent(options: WorkflowAgentOptions): Promise<WorkflowAgentResult> {
      const id = nextId("agent", options.id);
      const label = options.label ?? (options.role ? `Агент (${options.role})` : id);
      return runTrackedStep(
        id,
        label,
        "agent",
        (stepId) => executeAgentStep(hooks, stepId, options),
        {
          input: {
            backend: options.backend,
            role: options.role,
            continueJobId: options.continueJobId,
            sessionId: options.sessionId,
            provider: options.provider,
            model: options.model,
            thinking: options.thinking,
            task: options.task,
          },
          after: options.after,
        },
      );
    },

    async parallel<T extends Record<string, (ctx: WorkflowContext) => unknown>>(
      branches: T,
      options?: { id?: string; label?: string; after?: string[] },
    ): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
      const id = nextId("parallel", options?.id);
      const label = options?.label ?? `Параллельно (${Object.keys(branches).length})`;
      return runTrackedStep(
        id,
        label,
        "parallel",
        (parentStepId) => executeParallel(branchHelpers, parentStepId, branches),
        { after: options?.after },
      );
    },

    dag<TNodes extends Record<string, WorkflowDagNode<Record<string, any>, unknown>>>(
      nodes: TNodes,
      options?: WorkflowDagOptions,
    ): Promise<{ [K in keyof TNodes]: Awaited<ReturnType<TNodes[K]["run"]>> }> {
      return executeDag(
        {
          signal: hooks.signal,
          scopeBranch: scope?.branch,
          runTrackedStep,
          createScopedContext: (parentId, branch) =>
            createWorkflowContext(hooks, {
              parentId,
              branch: scope?.branch ? `${scope.branch}/${branch}` : branch,
            }),
        },
        nodes,
        options,
      );
    },

    loop<TState = unknown, TValue = TState>(
      options: WorkflowLoopOptions<TState, TValue>,
    ): Promise<WorkflowLoopResult<TValue>> {
      const id = nextId("loop", options.id);
      const label = options.label ?? `Цикл (до ${options.maxIterations})`;
      return runTrackedStep(
        id,
        label,
        "loop",
        (loopStepId) => executeLoop(branchHelpers, loopStepId, options),
        {
          input: { maxIterations: options.maxIterations, initial: options.initial },
          after: options.after,
        },
      );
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
        { input: { prompt: options.prompt }, after: options.after },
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
        () => runShellCommand(command, args, hooks.cwd, hooks.signal, options),
        { input: { command, args }, after: options?.after },
      );
    },

    workflow<TOutput = unknown>(
      workflowId: string,
      input?: unknown,
      options?: WorkflowCallOptions,
    ): Promise<TOutput> {
      return runSubWorkflowStep("workflow", { workflowId }, input, options);
    },

    slot<TOutput = unknown>(
      slot: WorkflowSlotId,
      input?: unknown,
      options?: WorkflowCallOptions,
    ): Promise<TOutput> {
      return runSubWorkflowStep("slot", { slot }, input, options);
    },
  };

  function runSubWorkflowStep<TOutput>(
    prefix: "workflow" | "slot",
    target: { workflowId?: string; slot?: WorkflowSlotId },
    input: unknown,
    options?: WorkflowCallOptions,
  ): Promise<TOutput> {
    const id = nextId(prefix, options?.id);
    const label = options?.label ?? target.workflowId ?? target.slot ?? id;
    return runTrackedStep(
      id,
      label,
      "workflow",
      async (stepId) => {
        const signal = options?.timeoutMs
          ? AbortSignal.any([hooks.signal, AbortSignal.timeout(options.timeoutMs)])
          : hooks.signal;
        const result = await hooks.onRunSubWorkflow({
          ...target,
          input,
          projectId: options?.projectId,
          cwd: options?.cwd,
          signal,
          parentStepId: stepId,
          onStarted(childRun) {
            hooks.onStepUpdate(stepId, {
              childRunId: childRun.id,
              childWorkflowId: childRun.workflowId,
              ...(options?.label ? {} : { label: childRun.workflowTitle }),
            });
          },
          onStatusChange(status) {
            hooks.onStepUpdate(stepId, { status });
          },
        });
        return result.output as TOutput;
      },
      { input: { ...target, input }, timeoutMs: options?.timeoutMs, after: options?.after },
    );
  }
}
