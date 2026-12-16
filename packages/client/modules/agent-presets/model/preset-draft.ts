import type {
  AgentPreset,
  AgentPresetDraft,
} from "@ai-projector/core/modules/agent-preset/index.ts";

export type PresetExecutorKind = "agent" | "workflow";

export interface PresetCardDraft {
  title: string;
  description: string;
  prompt: string;
  form: string;
  executor: PresetExecutorKind;
  workflowId: string;
  workflowInputJson: string;
  canvasTitle: string;
  canvasId: string;
  canvasBlockId: string;
}

export function createPresetDraft(): PresetCardDraft {
  return {
    title: "",
    description: "",
    prompt: "",
    form: "",
    executor: "agent",
    workflowId: "",
    workflowInputJson: "",
    canvasTitle: "",
    canvasId: "",
    canvasBlockId: "",
  };
}

export function formatWorkflowInput(value?: Record<string, unknown>): string {
  if (!value || !Object.keys(value).length) return "";
  return JSON.stringify(value, null, 2);
}

export function adoptPresetDraft(draft: PresetCardDraft, preset: AgentPreset): void {
  draft.title = preset.title;
  draft.description = preset.description ?? "";
  draft.prompt = preset.prompt;
  draft.form = preset.form ?? "";
  draft.executor = preset.workflowId ? "workflow" : "agent";
  draft.workflowId = preset.workflowId ?? "";
  draft.workflowInputJson = formatWorkflowInput(preset.workflowInput);
  draft.canvasTitle = preset.canvasTitle ?? "";
  draft.canvasId = preset.canvasId ?? "";
  draft.canvasBlockId = preset.canvasBlockId ?? "";
}

export function isPresetDraftDirty(draft: PresetCardDraft, preset: AgentPreset): boolean {
  const isWorkflow = draft.executor === "workflow";
  return (
    draft.title.trim() !== preset.title ||
    draft.description.trim() !== (preset.description ?? "") ||
    draft.prompt.trim() !== preset.prompt ||
    draft.form.trim() !== (preset.form ?? "") ||
    (isWorkflow ? draft.workflowId.trim() : "") !== (preset.workflowId ?? "") ||
    (isWorkflow ? draft.workflowInputJson.trim() : "") !==
      formatWorkflowInput(preset.workflowInput).trim() ||
    (isWorkflow ? draft.canvasTitle.trim() : "") !== (preset.canvasTitle ?? "") ||
    (isWorkflow ? draft.canvasId.trim() : "") !== (preset.canvasId ?? "") ||
    (isWorkflow ? draft.canvasBlockId.trim() : "") !== (preset.canvasBlockId ?? "")
  );
}

export function parseWorkflowInput(raw: string): Record<string, unknown> | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("Базовый вход workflow должен быть корректным JSON-объектом");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error('Базовый вход workflow должен быть JSON-объектом (например, {"mode": "fast"})');
  }
  const entries = Object.entries(parsed as Record<string, unknown>);
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export function payloadOfPresetDraft(draft: PresetCardDraft): AgentPresetDraft {
  const workflowId = draft.executor === "workflow" ? draft.workflowId.trim() : "";
  const workflowInput = workflowId ? parseWorkflowInput(draft.workflowInputJson) : undefined;
  const canvasTitle = workflowId ? draft.canvasTitle.trim() : "";
  const canvasId = workflowId ? draft.canvasId.trim() : "";
  const canvasBlockId = workflowId ? draft.canvasBlockId.trim() : "";
  return {
    title: draft.title.trim(),
    prompt: draft.prompt.trim(),
    ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
    ...(draft.form.trim() ? { form: draft.form.trim() } : {}),
    ...(workflowId ? { workflowId } : {}),
    ...(workflowInput ? { workflowInput } : {}),
    ...(canvasTitle ? { canvasTitle } : {}),
    ...(canvasId ? { canvasId } : {}),
    ...(canvasBlockId ? { canvasBlockId } : {}),
  };
}
