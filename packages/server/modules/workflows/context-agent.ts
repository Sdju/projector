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
  const isolate = options.isolate ?? resolvedRole?.isolate ?? false;
  const wt = isolate ? await createWorktree(env.projectId, env.cwd) : undefined;
  const job = await startJob({
    projectId: env.projectId,
    cwd: wt?.cwd ?? env.cwd,
    worktree: wt ? { id: wt.id, branch: wt.branch } : undefined,
    backend,
    role: resolvedRole ? snapshotOfRole(resolvedRole) : undefined,
    task: options.task,
    selection: options.selection ?? resolvedRole?.selection,
    unattended: options.unattended,
    origin: `workflow:${env.runId}`,
  });
  env.onStepUpdate(stepId, { jobId: job.id });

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
