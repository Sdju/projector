import {
  buildPresetWorkflowInput,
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

function watchBlock(preset: AgentPresetView) {
  return {
    id: preset.canvasBlockId?.trim() || DEFAULT_CANVAS_BLOCK,
    type: "workflow" as const,
    workflowId: preset.workflowId!,
    label: preset.title,
    showResult: true,
    showAsk: true,
    showRun: true,
  };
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
    doc = hit
      ? await readPresetCanvas(projectId, hit.id)
      : await createPresetCanvas(projectId, {
          title: canvasTitle || preset.title,
          blocks: [{ id: "heading", type: "heading", text: preset.title }, watchBlock(preset)],
        });
  }
  if (doc.archived) throw new Error(`Canvas «${doc.title}» в архиве`);
  let blockId = matchingCanvasWorkflowBlock(doc, preset.workflowId!, preset.canvasBlockId);
  if (!blockId) {
    const next = watchBlock(preset);
    if (
      doc.blocks.some((item) => item.id === next.id && !isWorkflowBlock(item, preset.workflowId!))
    )
      throw new Error(`В Canvas уже есть блок «${next.id}», это не workflow ${preset.workflowId}`);
    doc = await patchPresetCanvas(projectId, doc.id, {
      baseRevision: doc.revision,
      upsert: [next],
    });
    blockId = next.id;
  }
  return { id: doc.id, title: doc.title, blockId, baseRevision: doc.revision };
}

export async function startWorkflowPreset(
  preset: AgentPresetView,
  projectId: string | undefined,
  formData?: unknown,
) {
  if (!preset.workflowId) throw new Error("Пресет не запускает workflow");
  const wantsCanvas = !!(preset.canvasId?.trim() || preset.canvasTitle?.trim());
  if (wantsCanvas && !projectId) throw new Error("Canvas для пресета доступен только в проекте");
  const canvas = wantsCanvas ? await resolvePresetCanvas(preset, projectId!) : undefined;
  const input = buildPresetWorkflowInput(preset, formData);
  const run = await startPresetWorkflowRun({
    workflowId: preset.workflowId,
    projectId,
    ...(Object.keys(input).length ? { input } : {}),
    ...(canvas
      ? { canvas: { id: canvas.id, blockId: canvas.blockId, baseRevision: canvas.baseRevision } }
      : {}),
  });
  return { ...run, ...(canvas ? { canvas: { id: canvas.id, title: canvas.title } } : {}) };
}
