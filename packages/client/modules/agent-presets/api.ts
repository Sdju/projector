import type {
  AgentPresetBundle,
  AgentPresetDraft,
} from "@ai-projector/core/modules/agent-preset/index.ts";
import { requestJson, type RequestJsonOptions } from "../../common/utilities/request-json.ts";

function call<T>(url: string, options?: RequestJsonOptions): Promise<T> {
  return requestJson<T>(url, { fallbackError: "Пресеты агента недоступны", ...options });
}

/** Global presets and, when a project is named, its presets file and trust decision. */
export function readAgentPresets(projectId?: string): Promise<AgentPresetBundle> {
  const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return call<AgentPresetBundle>(`/api/agent/presets${query}`);
}

export function createAgentPreset(
  preset: Partial<AgentPresetDraft>,
  projectId?: string,
): Promise<AgentPresetBundle> {
  return call<AgentPresetBundle>("/api/agent/presets", {
    method: "POST",
    json: { preset, ...(projectId ? { projectId } : {}) },
  });
}

export function writeAgentPreset(
  id: string,
  preset: Partial<AgentPresetDraft>,
  projectId?: string,
): Promise<AgentPresetBundle> {
  return call<AgentPresetBundle>(`/api/agent/presets/${encodeURIComponent(id)}`, {
    method: "PUT",
    json: { preset, ...(projectId ? { projectId } : {}) },
  });
}

export function removeAgentPreset(id: string, projectId?: string): Promise<AgentPresetBundle> {
  const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return call<AgentPresetBundle>(`/api/agent/presets/${encodeURIComponent(id)}${query}`, {
    method: "DELETE",
  });
}

type PresetRun = { id: string; workflowId: string; workflowTitle: string; canvas?: { id: string } };
export async function startPresetWorkflowRun(body: {
  workflowId: string;
  projectId?: string;
  input?: unknown;
  canvas?: { id: string; blockId: string; baseRevision: number; newTask?: boolean };
}): Promise<PresetRun> {
  const data = await call<{
    run?: PresetRun;
  }>("/api/workflows/runs", {
    method: "POST",
    json: body,
  });
  if (!data.run?.id) throw new Error("Не удалось запустить workflow");
  return data.run;
}

export interface PresetCanvasSummary {
  id: string;
  title: string;
  revision: number;
  archived?: boolean;
}

export interface PresetCanvasDocument extends PresetCanvasSummary {
  blocks: Array<{ id: string; type: string; workflowId?: string; [key: string]: unknown }>;
}

function canvasUrl(projectId: string, canvasId?: string): string {
  const base = `/api/projects/${encodeURIComponent(projectId)}/canvases`;
  return canvasId ? `${base}/${encodeURIComponent(canvasId)}` : base;
}

export async function fetchPresetCanvases(projectId: string): Promise<PresetCanvasSummary[]> {
  const data = await call<PresetCanvasSummary[]>(canvasUrl(projectId));
  return Array.isArray(data) ? data : [];
}

export async function listPresetCanvases(projectId: string): Promise<PresetCanvasSummary[]> {
  try {
    return await fetchPresetCanvases(projectId);
  } catch {
    return [];
  }
}

export function readPresetCanvas(
  projectId: string,
  canvasId: string,
): Promise<PresetCanvasDocument> {
  return call<PresetCanvasDocument>(canvasUrl(projectId, canvasId));
}

export function createPresetCanvas(
  projectId: string,
  body: { title: string; blocks: unknown[] },
): Promise<PresetCanvasDocument> {
  return call<PresetCanvasDocument>(canvasUrl(projectId), {
    method: "POST",
    json: body,
  });
}

export function patchPresetCanvas(
  projectId: string,
  canvasId: string,
  body: { baseRevision: number; order?: string[]; upsert?: unknown[]; remove?: string[] },
): Promise<PresetCanvasDocument> {
  return call<PresetCanvasDocument>(canvasUrl(projectId, canvasId), {
    method: "PUT",
    json: body,
  });
}

export interface PresetWorkflowOption {
  id: string;
  title: string;
  source?: string;
}

/** Lists available workflows for the preset executor picker; returns empty on error. */
export async function listPresetWorkflows(projectId?: string): Promise<PresetWorkflowOption[]> {
  try {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    const data = await call<{ workflows?: PresetWorkflowOption[] }>(`/api/workflows${query}`);
    return Array.isArray(data.workflows) ? data.workflows : [];
  } catch {
    return [];
  }
}

export function setAgentPresetTrust(
  projectId: string,
  trusted: boolean,
): Promise<AgentPresetBundle> {
  return call<AgentPresetBundle>("/api/agent/presets/trust", {
    method: "PUT",
    json: { projectId, trusted },
  });
}
