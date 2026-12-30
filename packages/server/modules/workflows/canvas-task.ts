import { AsyncLocalStorage } from "node:async_hooks";
import type {
  StartWorkflowRequest,
  WorkflowRun,
} from "@ai-projector/core/modules/workflows/index.ts";
import {
  type MergePolicy,
  type JobPending,
  canvasRequestPending,
  clearCanvasJobs,
  assertCopyAvailable,
  createWorktree,
  holdJobWorktree,
  mergeWorktree,
  removeWorktree,
  worktreeCwd,
  worktreeDiff,
} from "../agent/index.ts";
import { documentFor } from "./canvas.ts";
import { hotState } from "../hot-state/index.ts";
import { HttpError } from "../http/index.ts";
import {
  type ActiveWorkflowRun,
  isLiveWorkflowRun,
  scheduleWorkflowBroadcast,
} from "./run-state.ts";
import { readRunRecord, writeRunRecord } from "./store.ts";

const settling = hotState("projectorCanvasSettling", () => new Set<string>());
export type CanvasBinding = NonNullable<WorkflowRun["canvas"]>;

export function assertCanvasRunOwner(run: WorkflowRun, binding: CanvasBinding) {
  if (
    !run.projectId ||
    !run.canvas ||
    run.canvas.id !== binding.id ||
    run.canvas.blockId !== binding.blockId
  )
    throw new HttpError(409, "Неверная привязка Canvas");
  const doc = documentFor(run.projectId, binding.id);
  if (
    doc.archived ||
    doc.runs?.[binding.blockId] !== run.id ||
    !doc.blocks.some(
      (b) =>
        b.id === binding.blockId &&
        b.type === "workflow" &&
        b.workflowId === run.workflowId &&
        (!run.canvas?.exclusive || b.showAsk),
    )
  )
    throw new HttpError(409, "Блок Canvas изменился");
}

function assertCanvasOwner(run: WorkflowRun, binding: CanvasBinding) {
  if (!run.canvas?.exclusive) throw new HttpError(409, "Неверная привязка Canvas");
  assertCanvasRunOwner(run, binding);
}

export function checkCanvasAnswer(
  live: ActiveWorkflowRun,
  binding: CanvasBinding | undefined,
  value: string,
  rev?: number,
) {
  if (live.run.canvas?.exclusive) {
    if (!binding || rev === undefined || live.controller.signal.aborted || live.run.endedAt)
      throw new HttpError(409, "Ответьте на Canvas задачи");
    assertCanvasOwner(live.run, binding);
    const request = live.pendingAnswer?.request;
    if (request && !canvasRequestPending(request.id, request.jobId)) {
      live.pendingAnswer?.reject(new Error("Запрос агента уже закрыт"));
      throw new HttpError(409, "Запрос агента уже закрыт");
    }
    if (live.run.pending?.options?.length && !live.run.pending.options.some((o) => o.id === value))
      throw new HttpError(400, "Выберите доступный вариант");
  }
}

export async function checkTaskBinding(
  run: WorkflowRun,
  options: StartWorkflowRequest,
  previous?: WorkflowRun,
  allowLiveCopy = false,
) {
  if (!run.projectId) return;
  if (previous?.taskWorktree) {
    const copy = previous.taskWorktree;
    if (!run.cwd || previous.projectId !== run.projectId || previous.workflowId !== run.workflowId)
      throw new HttpError(409, "Задача другого проекта или workflow");
    await worktreeCwd(run.projectId, copy.id, run.cwd);
    if (!allowLiveCopy) await assertCopyAvailable(run.projectId, copy.id, "job");
    if (
      (await readRunRecord(previous.id))?.taskWorktree?.id !== copy.id ||
      settling.has(previous.id)
    )
      throw new HttpError(409, "Копия задачи изменилась");
  } else if (!previous && typeof options.canvas?.id === "string") {
    const { id, blockId } = options.canvas;
    const owner = documentFor(run.projectId, id).runs?.[blockId];
    if (owner && (await readRunRecord(owner))?.taskWorktree)
      throw new HttpError(409, "Сначала примите или отклоните изменения предыдущей задачи");
  }
}

export function createCanvasTask(run: WorkflowRun, persist: () => void, signal: AbortSignal) {
  const project = run.projectId!,
    path = run.cwd!;
  const requests = new AsyncLocalStorage<{
    jobId: string;
    id: string;
    answer?: string;
    judge?: JobPending["judge"];
  }>();
  let creating: ReturnType<typeof createWorktree> | undefined;
  async function create() {
    const { id, branch, cwd } = await createWorktree(project, path);
    run.taskWorktree = { id, branch };
    persist();
    return { id, branch, cwd };
  }
  return {
    binding: { id: run.canvas!.id, blockId: run.canvas!.blockId, runId: run.id },
    requests,
    async copy() {
      const copy = run.taskWorktree;
      const result = copy
        ? { ...copy, cwd: await worktreeCwd(project, copy.id, path) }
        : await (creating ??= create());
      signal.throwIfAborted();
      assertCanvasOwner(run, run.canvas!);
      return result;
    },
  };
}

export async function canvasWorktree(
  runId: string,
  binding: CanvasBinding,
  id: string,
  action: "diff" | "merge" | "discard",
  policy?: MergePolicy,
) {
  if (settling.has(runId)) throw new HttpError(409, "Копия занята");
  settling.add(runId);
  try {
    const run = await readRunRecord(runId);
    if (
      !run?.projectId ||
      !run.cwd ||
      run.taskWorktree?.id !== id ||
      !run.endedAt ||
      isLiveWorkflowRun(runId)
    )
      throw new HttpError(409, "Копия задачи недоступна");
    assertCanvasOwner(run, binding);
    const release = holdJobWorktree(id);
    try {
      const { projectId, cwd } = run;
      if (action === "diff") return await worktreeDiff(projectId, id, cwd);
      await assertCopyAvailable(projectId, id, "job");
      await worktreeCwd(projectId, id, cwd);
      assertCanvasOwner(run, binding);
      const onRemoved = async () => {
        run.taskResolution = action;
        delete run.taskWorktree;
        run.rev++;
        await writeRunRecord(run);
        scheduleWorkflowBroadcast();
        await clearCanvasJobs(projectId, id);
      };
      const result =
        action === "merge"
          ? await mergeWorktree(
              projectId,
              id,
              cwd,
              policy && { ...policy, checkOwner: () => assertCanvasOwner(run, binding) },
              onRemoved,
            )
          : (await removeWorktree(projectId, id, cwd), { removed: true, message: "Копия удалена" });
      if (action === "discard") await onRemoved();
      return result;
    } finally {
      release();
    }
  } finally {
    settling.delete(runId);
  }
}
