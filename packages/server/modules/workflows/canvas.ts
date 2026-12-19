import type {
  StartWorkflowRequest,
  WorkflowContext,
  WorkflowRun,
} from "@ai-projector/core/modules/workflows/index.ts";
import { canvasStore } from "../canvas/index.ts";
import { broadcastEvent } from "../events/index.ts";
import { HttpError } from "../http/index.ts";
import { isLiveWorkflowRun } from "./run-state.ts";

export function documentFor(project: string, id: string) {
  const store = canvasStore();
  try {
    return store.read(project, id);
  } finally {
    store.close();
  }
}
export function ownsTask(run: WorkflowRun) {
  return (
    !!run.canvas &&
    !!run.projectId &&
    documentFor(run.projectId, run.canvas.id).runs?.[run.canvas.blockId] === run.id
  );
}

export function bindWorkflowCanvas(
  run: WorkflowRun,
  options: StartWorkflowRequest,
  signal: AbortSignal,
  previous?: WorkflowRun,
): WorkflowContext["canvas"] {
  const binding = previous?.canvas ?? options.canvas;
  if (binding === undefined) {
    if (run.canvas?.exclusive) throw new HttpError(400, "Запустите задачу из Canvas");
    return;
  }
  const project = run.projectId;
  if (
    !project ||
    !binding ||
    typeof binding.id !== "string" ||
    typeof binding.blockId !== "string" ||
    (previous &&
      (previous.projectId !== project ||
        previous.workflowId !== run.workflowId ||
        !previous.canvas))
  )
    throw new HttpError(400, "Неверная привязка Canvas");
  const { id, blockId } = binding;
  function access(operation: "bind" | "read" | "patch", change?: unknown) {
    signal.throwIfAborted();
    const store = canvasStore();
    try {
      const doc = store.read(project!, id);
      const owner = doc.runs?.[blockId];
      const block = doc.blocks.find((b) => b.id === blockId);
      if (
        doc.archived ||
        block?.type !== "workflow" ||
        block.workflowId !== run.workflowId ||
        (run.canvas?.exclusive && !block.showAsk)
      )
        throw new HttpError(409, "Действие Canvas недоступно");
      if (operation === "bind") {
        if (
          (previous
            ? owner !== previous.id
            : !store.fresh(project!, id, options.canvas?.baseRevision)) ||
          (owner && isLiveWorkflowRun(owner))
        )
          throw new HttpError(409, "Действие Canvas изменилось или уже выполняется");
      } else if (owner !== run.id || run.endedAt)
        throw new HttpError(409, "Запуск не управляет этим Canvas");
      if (operation === "read") return doc;
      if (operation === "patch" && (!change || typeof change !== "object" || "action" in change))
        throw new HttpError(400, "Ожидается обновление блоков");
      const updated =
        operation === "bind"
          ? store.bind(project!, doc, blockId, run.id)
          : store.patch(project!, id, change);
      broadcastEvent("canvas-changed", { projectId: project, id, revision: updated.revision });
      return updated;
    } finally {
      store.close();
    }
  }
  access("bind");
  run.canvas = { ...run.canvas, id, blockId };
  return { ...run.canvas, read: () => access("read"), patch: (change) => access("patch", change) };
}
