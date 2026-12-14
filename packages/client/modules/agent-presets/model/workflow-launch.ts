import {
  buildPresetWorkflowInput,
  presetIsWorkflow,
  type AgentPresetView,
} from "@ai-projector/core/modules/agent-preset/index.ts";
import { startPresetWorkflowRun } from "../api.ts";

export function workflowPresetsOf(presets: AgentPresetView[]): AgentPresetView[] {
  return presets.filter((preset) => presetIsWorkflow(preset));
}

export function chatPresetsOf(presets: AgentPresetView[]): AgentPresetView[] {
  return presets.filter((preset) => !presetIsWorkflow(preset));
}

export async function startWorkflowPreset(
  preset: AgentPresetView,
  projectId: string | undefined,
  formData?: unknown,
) {
  if (!preset.workflowId) throw new Error("Пресет не запускает workflow");
  const input = buildPresetWorkflowInput(preset, formData);
  return startPresetWorkflowRun({
    workflowId: preset.workflowId,
    projectId,
    ...(Object.keys(input).length ? { input } : {}),
  });
}
