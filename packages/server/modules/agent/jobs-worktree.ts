import { referencedMessageParts } from "@ai-projector/core/modules/agent-message/index.ts";
import { assertCopyAvailable } from "./worktree-inventory.ts";
import { isFinished, live, persist, wake } from "./jobs-live.ts";
import {
  jobIds,
  loadJob,
  markJobWorktreeCleared,
  publicJob,
  saveJob,
  type AgentJob,
} from "./jobs-store.ts";
import { readJob, startJob } from "./jobs.ts";
import { loadProjects } from "../projects/index.ts";
import type { MergePolicy } from "./worktree-merge.ts";
import { forkWorktree, mergeWorktree, removeWorktree } from "./worktrees.ts";
import { assertAgentRunnable } from "./registry.ts";
import { hotState } from "../hot-state/index.ts";
import { ConflictError, NotFoundError } from "../http/index.ts";

/** Copy mutations are exclusive across retry, fork, follow-up, merge and discard. */
const copies = hotState("projectorJobCopies", () => new Set<string>());

export function holdJobWorktree(id: string): () => void {
  if (copies.has(id)) throw new ConflictError("Копия уже занята другим заданием");
  copies.add(id);
  return () => copies.delete(id);
}

async function assertCopyFree(id: string, owner: string): Promise<void> {
  const jobs = await Promise.all(
    (await jobIds()).map(async (item) => live.get(item)?.job ?? (await loadJob(item))),
  );
  if (
    jobs.some(
      (job) => job && job.id !== owner && !isFinished(job.status) && job.worktree?.id === id,
    )
  )
    throw new ConflictError("Копия уже занята другим заданием");
}

function finishedCopy(job: AgentJob): { id: string; branch: string } {
  if (!isFinished(job.status)) throw new ConflictError("Дождитесь завершения задания");
  if (job.canvasTask) throw new Error("Копией управляет Canvas задачи");
  if (!job.worktree) throw new Error("Задание работает без копии");
  return job.worktree;
}

/** Forgets the copy without making its old record read or resume another folder. */
export async function clearJobWorktree(
  id: string,
  transferredTo?: string,
): Promise<AgentJob | null> {
  const settled = (job: AgentJob) => {
    if (!isFinished(job.status)) throw new ConflictError("Дождитесь завершения задания");
    markJobWorktreeCleared(job, transferredTo);
    return job;
  };
  const entry = live.get(id);
  if (entry) {
    const job = settled(entry.job);
    await persist(entry);
    wake(entry);
    return publicJob(job);
  }
  const job = await loadJob(id);
  if (!job) return null;
  settled(job);
  await saveJob(job);
  return publicJob(job);
}

/** The task may span multiple runs and retries. Retire every surviving job reference. */
export async function clearCanvasJobs(project: string, copy: string) {
  for (const id of await jobIds()) {
    const job = live.get(id)?.job ?? (await loadJob(id));
    if (job?.canvasTask && job.projectId === project && job.worktree?.id === copy)
      await clearJobWorktree(id);
  }
}

/** Starts a second job in a new copy that begins from what this job's copy has now. */
export async function forkJob(id: string, task?: string): Promise<AgentJob | null> {
  const initial = await readJob(id);
  if (!initial) return null;
  const worktree = finishedCopy(initial.job);
  const release = holdJobWorktree(worktree.id);
  try {
    const found = await readJob(id);
    if (!found) return null;
    const { job } = found;
    finishedCopy(job);
    await assertCopyFree(worktree.id, id);
    const project = (await loadProjects()).find((item) => item.id === job.projectId);
    if (!project) throw new NotFoundError("Проект не найден");
    assertAgentRunnable(job.backend, job.projectId);
    const copy = await forkWorktree(project.id, project.path, job.cwd);
    const customTask = task?.trim();
    const nextTask = customTask || job.task;
    const nextParts = customTask ? referencedMessageParts(nextTask, job.parts) : job.parts;
    return await startJob({
      backend: job.backend,
      task: nextTask,
      ...(nextParts?.length ? { parts: nextParts } : {}),
      projectId: job.projectId,
      cwd: copy.cwd,
      worktree: { id: copy.id, branch: copy.branch },
      origin: job.origin,
      botId: job.botId,
      itemId: job.itemId,
      role: job.role,
      selection: job.selection,
      permissionMode: job.permissionMode,
      unattended: job.unattended,
    }).catch(async (error: unknown) => {
      await removeWorktree(project.id, copy.id, project.path);
      throw error;
    });
  } finally {
    release();
  }
}

/** Starts the same task again after a failure: the same folder, copy and native session. */
export async function retryJob(
  id: string,
  task?: string,
  append = false,
): Promise<AgentJob | null> {
  const initial = await readJob(id);
  if (!initial) return null;
  if (initial.job.canvasTask) throw new Error("Продолжите задачу через workflow");
  if (initial.job.worktreeCleared)
    throw new Error("Копия задания удалена или передана другому заданию");
  if (!isFinished(initial.job.status)) throw new ConflictError("Задание ещё работает");
  const worktree = initial.job.worktree;
  const release = worktree ? holdJobWorktree(worktree.id) : undefined;
  try {
    const found = await readJob(id);
    if (!found) return null;
    const { job } = found;
    if (job.worktreeCleared || !isFinished(job.status))
      throw new ConflictError("Задание ещё работает или его копия уже передана");
    const text = task?.trim();
    // A follow-up keeps the original goal; a retry with new words replaces it.
    const nextTask = text ? (append ? `${job.task}\n\n${text}` : text) : job.task;
    if (worktree) await assertCopyFree(worktree.id, id);
    const nextParts = !text || append ? job.parts : referencedMessageParts(nextTask, job.parts);
    const next = await startJob({
      backend: job.backend,
      task: nextTask,
      ...(nextParts?.length ? { parts: nextParts } : {}),
      projectId: job.projectId,
      cwd: job.cwd,
      worktree,
      origin: job.origin,
      botId: job.botId,
      itemId: job.itemId,
      sessionId: job.sessionId,
      role: job.role,
      selection: job.selection,
      permissionMode: job.permissionMode,
      unattended: job.unattended,
    });
    // The copy belongs to the new run now: the old record must not offer merge/discard on it.
    if (worktree) await clearJobWorktree(id, next.id);
    return next;
  } finally {
    release?.();
  }
}

/** Merges or discards a copy only while no other job owns or is transferring it. */
export async function settleJobWorktree(
  id: string,
  action: "merge" | "discard",
  policy?: MergePolicy,
) {
  const initial = await readJob(id);
  if (!initial) return null;
  const worktree = finishedCopy(initial.job);
  const release = holdJobWorktree(worktree.id);
  try {
    const found = await readJob(id);
    if (!found) return null;
    const { job } = found;
    finishedCopy(job);
    await assertCopyFree(worktree.id, id);
    const project = (await loadProjects()).find((item) => item.id === job.projectId);
    if (!project) throw new NotFoundError("Проект не найден");
    await assertCopyAvailable(project.id, worktree.id, "job");
    let updated: AgentJob | null = job;
    const result =
      action === "merge"
        ? await mergeWorktree(project.id, worktree.id, project.path, policy, async () => {
            updated = await clearJobWorktree(id);
          })
        : (await removeWorktree(project.id, worktree.id, project.path),
          { discarded: true, removed: true });
    return { ...result, job: action === "discard" ? await clearJobWorktree(id) : updated };
  } finally {
    release();
  }
}
