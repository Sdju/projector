import type {
  WorkflowAgentOptions,
  WorkflowAgentResult,
  WorkflowStepRecord,
} from "@ai-projector/core/modules/workflows/index.ts";
import { snapshotOfRole } from "@ai-projector/core/modules/agent-role/index.ts";
import { createWorktree, isFinished, jobDiff, startJob, waitForJob } from "../agent/index.ts";
import { readAgentRole } from "../agent-roles/index.ts";

export interface AgentStepEnv {
  runId: string;
  projectId?: string;
  cwd?: string;
  signal: AbortSignal;
  onStepUpdate(stepId: string, patch: Partial<WorkflowStepRecord>): void;
}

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

export async function executeAgentStep(
  env: AgentStepEnv,
  stepId: string,
  options: WorkflowAgentOptions,
): Promise<WorkflowAgentResult> {
  if (!env.projectId || !env.cwd) {
    throw new Error("Шаг ctx.agent требует projectId и путь проекта.");
  }
  const resolvedRole = options.role ? await readAgentRole(options.role, env.projectId) : undefined;
  if (options.role && !resolvedRole) {
    throw new Error(`Неизвестная или недоверенная роль агента: "${options.role}".`);
  }
  const backend = options.backend ?? resolvedRole?.agent;
  if (!backend) {
    throw new Error("Шаг ctx.agent требует backend или chat-роль с выбранным агентом.");
  }
  const selection = mergeWorkflowSelection(backend, resolvedRole?.selection, options);
  const isolate = options.isolate ?? resolvedRole?.isolate ?? false;
  const wt = isolate ? await createWorktree(env.projectId, env.cwd) : undefined;
  const job = await startJob({
    projectId: env.projectId,
    cwd: wt?.cwd ?? env.cwd,
    worktree: wt ? { id: wt.id, branch: wt.branch } : undefined,
    backend,
    role: resolvedRole ? snapshotOfRole(resolvedRole) : undefined,
    task: options.task,
    selection,
    unattended: options.unattended,
    origin: `workflow:${env.runId}`,
  });
  const selectedModel = selection?.model ?? selection?.provider?.split(":").slice(1).join(":");
  const selectedThinking = selection?.thinking ?? selection?.effort;
  env.onStepUpdate(stepId, {
    jobId: job.id,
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
  while (!isFinished(current.status)) {
    if (env.signal.aborted) throw new Error("Запуск workflow остановлен.");
    env.onStepUpdate(stepId, {
      status: current.status === "needs-user" ? "needs-user" : "running",
    });
    const next = await waitForJob(job.id, current.rev, 30);
    if (!next) break;
    current = next.job;
  }

  if (current.status === "error" || current.status === "stopped") {
    throw new Error(current.error || `Задание агента завершилось со статусом ${current.status}`);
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
}
