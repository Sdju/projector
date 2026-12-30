import { realpath } from "node:fs/promises";
import {
  isWorkflowRunFinished,
  summarizeWorkflowRun,
  type WorkflowRun,
  type WorkflowRunSummary,
} from "@ai-projector/core/modules/workflows/index.ts";
import { HttpError } from "../http/index.ts";
import { loadProjects } from "../projects/index.ts";
import { ownsTask } from "./canvas.ts";
import {
  listRetainedWorkflowRuns,
  readRetainedWorkflowRun,
  removeRetainedWorkflowRun,
  scheduleWorkflowBroadcast,
  workflowRunState,
} from "./run-state.ts";
import { persistFinalWorkflowRun, STOPPED_WORKFLOW_ERROR } from "./stale.ts";
import { listRunRecords, readRunRecord, removeRunRecord } from "./store.ts";

export async function resolveProjectCwd(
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

export async function readWorkflowRun(id: string): Promise<WorkflowRun | undefined> {
  const live = workflowRunState.active.get(id);
  if (live) return live.run;
  return readRetainedWorkflowRun(id) ?? readRunRecord(id);
}

export async function listWorkflowRuns(filter?: {
  projectId?: string;
  workflowId?: string;
  activeMerge?: string;
}): Promise<WorkflowRunSummary[]> {
  if (filter?.activeMerge) {
    for (const { run } of workflowRunState.active.values()) {
      if (
        run.projectId === filter.projectId &&
        run.slot === "git.mergeWorktree" &&
        (run.input as { worktreeId?: string })?.worktreeId === filter.activeMerge
      )
        return [summarizeWorkflowRun(run)];
    }
    return [];
  }
  const merged = new Map(
    (await listRunRecords(filter)).map((summary) => [summary.id, summary] as const),
  );
  const liveRuns = [
    ...[...workflowRunState.active.values()].map((entry) => entry.run),
    ...listRetainedWorkflowRuns(),
  ];
  for (const run of liveRuns) {
    if (filter?.projectId && run.projectId !== filter.projectId) continue;
    if (filter?.workflowId && run.workflowId !== filter.workflowId) continue;
    merged.set(run.id, summarizeWorkflowRun(run));
  }
  return [...merged.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 200);
}

export async function stopWorkflowRun(id: string): Promise<WorkflowRun> {
  const live = workflowRunState.active.get(id);
  if (live) {
    live.controller.abort();
    return live.done;
  }
  const retained = readRetainedWorkflowRun(id);
  if (retained) return retained;
  const stored = await readRunRecord(id);
  if (!stored) throw new HttpError(404, `Запуск workflow "${id}" не найден.`);
  if (isWorkflowRunFinished(stored.status)) return stored;
  return persistFinalWorkflowRun(stored, "stopped", STOPPED_WORKFLOW_ERROR);
}

export async function deleteWorkflowRun(id: string): Promise<void> {
  const live = workflowRunState.active.get(id);
  if (live && !isWorkflowRunFinished(live.run.status)) {
    throw new HttpError(409, "Нельзя удалить выполняющийся запуск workflow.");
  }
  const existing = live?.run ?? readRetainedWorkflowRun(id) ?? (await readRunRecord(id));
  if (!existing) throw new HttpError(404, `Запуск workflow "${id}" не найден.`);
  if (!isWorkflowRunFinished(existing.status)) {
    throw new HttpError(409, "Нельзя удалить незавершённый запуск workflow.");
  }
  if (existing.taskWorktree && ownsTask(existing))
    throw new HttpError(409, "Сначала примите или отклоните изменения на Canvas");
  await removeRunRecord(id);
  if (live) workflowRunState.active.delete(id);
  removeRetainedWorkflowRun(id);
  scheduleWorkflowBroadcast();
}
