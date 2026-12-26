import {
  buildPresetWorkflowInput,
  presetBindsCanvas,
  presetIsWorkflow,
  type AgentPresetView,
} from "@ai-projector/core/modules/agent-preset/index.ts";
import {
  createPresetCanvas,
  fetchPresetCanvases,
  patchPresetCanvas,
  readPresetCanvas,
  startPresetWorkflowRun,
  type PresetCanvasDocument,
} from "../api.ts";
import { canvasFieldsFromPresetForm } from "./canvas-form.ts";

export { presetBindsCanvas };

export function workflowPresetsOf(presets: AgentPresetView[]): AgentPresetView[] {
  return presets.filter((preset) => presetIsWorkflow(preset));
}

export function chatPresetsOf(presets: AgentPresetView[]): AgentPresetView[] {
  return presets.filter((preset) => !presetIsWorkflow(preset));
}

const DEFAULT_CANVAS_BLOCK = "run";

function isWorkflowBlock(
  block: PresetCanvasDocument["blocks"][number],
  workflowId: string,
): boolean {
  return block.type === "workflow" && block.workflowId === workflowId;
}

export function matchingCanvasWorkflowBlock(
  doc: PresetCanvasDocument,
  workflowId: string,
  preferred?: string,
): string | undefined {
  if (preferred) {
    const block = doc.blocks.find((item) => item.id === preferred);
    return block && isWorkflowBlock(block, workflowId) ? preferred : undefined;
  }
  return doc.blocks.find((item) => isWorkflowBlock(item, workflowId))?.id;
}

function watchBlock(preset: AgentPresetView, existing?: PresetCanvasDocument["blocks"][number]) {
  const fields = canvasFieldsFromPresetForm(preset.form);
  const input = buildPresetWorkflowInput(preset);
  const resolvedFields = fields.length
    ? fields
    : Array.isArray(existing?.fields) && existing.fields.length
      ? existing.fields
      : undefined;
  const resolvedInput = Object.keys(input).length
    ? input
    : existing?.input && typeof existing.input === "object" && !Array.isArray(existing.input)
      ? existing.input
      : undefined;
  return {
    id: existing?.id ?? (preset.canvasBlockId?.trim() || DEFAULT_CANVAS_BLOCK),
    type: "workflow" as const,
    workflowId: preset.workflowId!,
    label: typeof existing?.label === "string" && !preset.form ? existing.label : preset.title,
    ...(resolvedFields ? { fields: resolvedFields } : {}),
    ...(resolvedInput ? { input: resolvedInput } : {}),
    showAsk: typeof existing?.showAsk === "boolean" ? existing.showAsk : true,
    showRun: typeof existing?.showRun === "boolean" ? existing.showRun : true,
    showResult: typeof existing?.showResult === "boolean" ? existing.showResult : true,
  };
}

function briefBlock(preset: AgentPresetView) {
  const text = preset.description?.trim();
  if (!text) return;
  return { id: "brief", type: "text" as const, text };
}

function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== typeof right || left === null || right === null) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((item, index) => sameValue(item, right[index]));
  }
  if (typeof left === "object") {
    const a = left as Record<string, unknown>;
    const b = right as Record<string, unknown>;
    const aKeys = Object.keys(a).filter((key) => a[key] !== undefined);
    const bKeys = Object.keys(b).filter((key) => b[key] !== undefined);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
  }
  return false;
}

function orderWithBrief(blocks: PresetCanvasDocument["blocks"], addedBlockId?: string): string[] {
  const ids = blocks.map((item) => item.id).filter((id) => id !== "brief");
  const headingIndex = ids.indexOf("heading");
  ids.splice(headingIndex >= 0 ? headingIndex + 1 : 0, 0, "brief");
  if (addedBlockId && !ids.includes(addedBlockId)) ids.push(addedBlockId);
  return ids;
}

async function resolvePresetCanvas(
  preset: AgentPresetView,
  projectId: string,
): Promise<{ id: string; title: string; blockId: string; baseRevision: number }> {
  const canvasId = preset.canvasId?.trim();
  const canvasTitle = preset.canvasTitle?.trim();
  let doc: PresetCanvasDocument;
  if (canvasId) {
    doc = await readPresetCanvas(projectId, canvasId);
  } else {
    const listed = await fetchPresetCanvases(projectId);
    const hit = listed.find((item) => !item.archived && item.title === canvasTitle);
    if (!hit) {
      const seed = watchBlock(preset);
      const brief = briefBlock(preset);
      doc = await createPresetCanvas(projectId, {
        title: canvasTitle || preset.title,
        blocks: [
          { id: "heading", type: "heading", text: preset.title },
          ...(brief ? [brief] : []),
          seed,
        ],
      });
      return { id: doc.id, title: doc.title, blockId: seed.id, baseRevision: doc.revision };
    }
    doc = await readPresetCanvas(projectId, hit.id);
  }
  if (doc.archived) throw new Error(`Canvas «${doc.title}» в архиве`);
  let blockId = matchingCanvasWorkflowBlock(doc, preset.workflowId!, preset.canvasBlockId);
  const existingBlock = blockId ? doc.blocks.find((item) => item.id === blockId) : undefined;
  const next = watchBlock(preset, existingBlock);
  const upsert: Array<Record<string, unknown>> = [];
  let addedBlockId: string | undefined;
  if (!blockId) {
    if (
      doc.blocks.some((item) => item.id === next.id && !isWorkflowBlock(item, preset.workflowId!))
    )
      throw new Error(`В Canvas уже есть блок «${next.id}», это не workflow ${preset.workflowId}`);
    upsert.push(next);
    blockId = next.id;
    addedBlockId = next.id;
  } else if (!sameValue(existingBlock, next)) {
    upsert.push(next);
  }
  const brief = briefBlock(preset);
  const existingBrief = doc.blocks.find((item) => item.id === "brief");
  let order: string[] | undefined;
  if (
    brief &&
    (!existingBrief || existingBrief.type === "text") &&
    !sameValue(existingBrief, brief)
  ) {
    upsert.push(brief);
    if (!existingBrief) {
      order = orderWithBrief(doc.blocks, addedBlockId);
    }
  }
  if (upsert.length) {
    doc = await patchPresetCanvas(projectId, doc.id, {
      baseRevision: doc.revision,
      ...(order ? { order } : {}),
      upsert,
    });
  }
  return { id: doc.id, title: doc.title, blockId, baseRevision: doc.revision };
}

/** Creates or updates the Canvas of a workflow preset without starting a run. */
export async function preparePresetCanvas(preset: AgentPresetView, projectId: string) {
  if (!preset.workflowId) throw new Error("Пресет не запускает workflow");
  if (!presetBindsCanvas(preset)) throw new Error("У пресета нет Canvas");
  const canvas = await resolvePresetCanvas(preset, projectId);
  return { id: canvas.id, title: canvas.title };
}

export async function startWorkflowPreset(
  preset: AgentPresetView,
  projectId: string | undefined,
  formData?: unknown,
) {
  if (!preset.workflowId) throw new Error("Пресет не запускает workflow");
  const wantsCanvas = presetBindsCanvas(preset);
  if (wantsCanvas && !projectId) throw new Error("Canvas для пресета доступен только в проекте");
  const canvas = wantsCanvas ? await resolvePresetCanvas(preset, projectId!) : undefined;
  const input = buildPresetWorkflowInput(preset, formData);
  const run = await startPresetWorkflowRun({
    workflowId: preset.workflowId,
    projectId,
    ...(Object.keys(input).length ? { input } : {}),
    ...(canvas
      ? {
          canvas: {
            id: canvas.id,
            blockId: canvas.blockId,
            baseRevision: canvas.baseRevision,
            newTask: true,
          },
        }
      : {}),
  });
  // The tab loads its actual title. A failed follow-up read must not turn a successful start into a retry.
  return {
    ...run,
    canvas: canvas ? { id: run.canvas?.id ?? canvas.id, title: canvas.title } : undefined,
  };
}

export type WorkflowPresetOutcome =
  | { kind: "canvas"; id: string; title: string }
  | { kind: "run"; id: string; title: string };

/** Opens a Canvas preset without starting it, or launches a regular workflow preset. */
export async function executeWorkflowPreset(
  preset: AgentPresetView,
  projectId: string | undefined,
  formData?: unknown,
): Promise<WorkflowPresetOutcome> {
  if (presetBindsCanvas(preset) && formData === undefined) {
    if (!projectId) throw new Error("Canvas для пресета доступен только в проекте");
    const canvas = await preparePresetCanvas(preset, projectId);
    return { kind: "canvas", id: canvas.id, title: canvas.title };
  }
  const run = await startWorkflowPreset(preset, projectId, formData);
  return run.canvas
    ? { kind: "canvas", id: run.canvas.id, title: run.canvas.title }
    : { kind: "run", id: run.id, title: run.workflowTitle };
}
