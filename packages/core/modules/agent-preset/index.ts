/**
 * A ready-made first request for an agent chat. A preset is offered on the empty chat screen of
 * every agent: a click puts its prompt into the composer, or opens the form the agent wrote into
 * it. Global presets live in the user's data, project presets live in `.projector/presets.json`
 * and stay inert until the user trusts that exact file.
 */
export interface AgentPreset {
  /** Stable id; project presets may shadow a global preset with the same id. */
  id: string;
  /** Short label of the starter chip. */
  title: string;
  description?: string;
  /** The request sent to the agent (or passed as `input.prompt` to a workflow). Empty allowed when form or workflowId is set. */
  prompt: string;
  /** Vue markup of a form (`Form` or `IntelligentForm`): the user fills it before sending. */
  form?: string;
  /** Optional workflow executor id; when set, this starter launches the workflow instead of the chat agent. */
  workflowId?: string;
  /** Optional base JSON input merged with form values when launching `workflowId`. */
  workflowInput?: Record<string, unknown>;
  /** Existing Canvas document to bind the run to (project-local UUID). */
  canvasId?: string;
  /** Find or create a Canvas by title when `canvasId` is absent (portable in project presets). */
  canvasTitle?: string;
  /** Workflow block on that Canvas; default is the first matching `workflowId` or `run`. */
  canvasBlockId?: string;
}

/** The user-editable part of a preset; the server gives a new preset its id. */
export interface AgentPresetDraft {
  title: string;
  description?: string;
  prompt: string;
  form?: string;
  workflowId?: string;
  workflowInput?: Record<string, unknown>;
  canvasId?: string;
  canvasTitle?: string;
  canvasBlockId?: string;
}

/** Where a preset comes from: the user's data or the trusted file of the current project. */
export type AgentPresetSource = "global" | "project";

export interface AgentPresetView extends AgentPreset {
  source: AgentPresetSource;
}

/** The user's own presets, stored in `$XDG_DATA_HOME/projector/agent/presets.json`. */
export interface AgentPresetSettings {
  presets: AgentPreset[];
  file: string;
}

/** Presets of `.projector/presets.json`; they are inert until the file is trusted. */
export interface AgentProjectPresetState {
  projectId: string;
  /** Real folder of the project, the key of the trust decision. */
  path: string;
  file: string;
  exists: boolean;
  trusted: boolean;
  hash?: string;
  presets: AgentPreset[];
  /** Why the file could not be read or is unsafe; presets stay empty. */
  problem?: string;
}

/** Everything the settings and the empty chat screen need in one response. */
export interface AgentPresetBundle extends AgentPresetSettings {
  project?: AgentProjectPresetState;
}

export const AGENT_PRESET_ID = /^[a-z][a-z0-9-]{1,39}$/;
const WORKFLOW_TARGET_ID = /^[a-z0-9][a-z0-9._/-]{0,119}$/;
const CANVAS_DOCUMENT_ID = /^[a-f0-9-]{36}$/;
const CANVAS_BLOCK_ID = /^[a-zA-Z0-9_-]{1,80}$/;

export const AGENT_PRESET_LIMITS = {
  title: 80,
  description: 400,
  prompt: 8_000,
  form: 20_000,
  workflowId: 120,
  canvasTitle: 200,
} as const;

export const projectPresetsRelativeFile = ".projector/presets.json";

function limited(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function normalizeWorkflowId(value: unknown): string | undefined {
  const id = limited(value, AGENT_PRESET_LIMITS.workflowId);
  if (!id) return undefined;
  if (!WORKFLOW_TARGET_ID.test(id) || id.includes("..") || id.endsWith("/")) return undefined;
  return id;
}

function normalizeWorkflowInput(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>);
  if (!entries.length) return undefined;
  return Object.fromEntries(entries);
}

/**
 * Reads a preset from a settings file, a command argument or a request body. Missing or broken
 * fields are dropped; a preset without a title or without anything to send is not a preset.
 */
export function normalizeAgentPreset(value: unknown): AgentPresetDraft | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const title = limited(row.title, AGENT_PRESET_LIMITS.title);
  if (!title) return undefined;
  const prompt = limited(row.prompt, AGENT_PRESET_LIMITS.prompt);
  const form = limited(row.form, AGENT_PRESET_LIMITS.form);
  const workflowId = normalizeWorkflowId(row.workflowId);
  if (!prompt && !form && !workflowId) return undefined;
  const description = limited(row.description, AGENT_PRESET_LIMITS.description);
  const workflowInput = workflowId ? normalizeWorkflowInput(row.workflowInput) : undefined;
  const canvasId = workflowId ? normalizeCanvasId(row.canvasId) : undefined;
  const canvasTitle = workflowId ? limited(row.canvasTitle, AGENT_PRESET_LIMITS.canvasTitle) : "";
  const canvasBlockId = workflowId ? normalizeCanvasBlockId(row.canvasBlockId) : undefined;
  return {
    title,
    ...(description ? { description } : {}),
    prompt,
    ...(form ? { form } : {}),
    ...(workflowId ? { workflowId } : {}),
    ...(workflowInput ? { workflowInput } : {}),
    ...(canvasId ? { canvasId } : {}),
    ...(canvasTitle ? { canvasTitle } : {}),
    ...(canvasBlockId ? { canvasBlockId } : {}),
  };
}

function normalizeCanvasId(value: unknown): string | undefined {
  const id = typeof value === "string" ? value.trim() : "";
  return CANVAS_DOCUMENT_ID.test(id) ? id : undefined;
}

function normalizeCanvasBlockId(value: unknown): string | undefined {
  const id = typeof value === "string" ? value.trim() : "";
  return CANVAS_BLOCK_ID.test(id) ? id : undefined;
}

export function isAgentPresetId(value: unknown): value is string {
  return typeof value === "string" && AGENT_PRESET_ID.test(value);
}

/** The chip label for a preset kind: a form opens, a text preset fills the composer. */
export function presetNeedsForm(preset: Pick<AgentPreset, "form">): boolean {
  return !!preset.form?.trim();
}

/** Whether the preset launches a workflow instead of sending a chat message to an agent. */
export function presetIsWorkflow(preset: Pick<AgentPreset, "workflowId">): boolean {
  return !!preset.workflowId?.trim();
}

/** Workflow preset that should open a Canvas instead of a dialog or a run tab. */
export function presetBindsCanvas(preset: Pick<AgentPreset, "canvasId" | "canvasTitle">): boolean {
  return !!(preset.canvasId?.trim() || preset.canvasTitle?.trim());
}

/**
 * Merges a preset's base `workflowInput`, submitted form values, and optional `prompt`
 * into the `input` payload passed to `ide.workflow.run`.
 */
export function buildPresetWorkflowInput(
  preset: Pick<AgentPreset, "prompt" | "workflowInput">,
  formData?: unknown,
): Record<string, unknown> {
  const base = preset.workflowInput ? { ...preset.workflowInput } : {};
  const fromForm =
    formData && typeof formData === "object" && !Array.isArray(formData)
      ? (formData as Record<string, unknown>)
      : formData !== undefined
        ? { value: formData }
        : {};
  const merged: Record<string, unknown> = { ...base, ...fromForm };
  const prompt = preset.prompt.trim();
  if (prompt && merged.prompt === undefined) {
    merged.prompt = prompt;
  }
  return merged;
}
