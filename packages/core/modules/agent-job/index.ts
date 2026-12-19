/**
 * Safe controls a job-start command may pass to a background job. Permission controls
 * (`mode`, `permission-mode`, ...) stay with the role or the user's explicit mode choice, never
 * with a command's `selection`. Direct `POST /api/agent/jobs` keeps arbitrary backend controls
 * through `selectionFrom`.
 */
export const JOB_SELECTION_FIELDS = [
  "model",
  "provider",
  "effort",
  "thinking",
  "reasoning_effort",
  "fast",
  "budget",
  "steps",
] as const;

export type AgentJobSelection = Record<string, string>;

const SAFE_FIELDS = new Set<string>(JOB_SELECTION_FIELDS);
const MAX_VALUE = 300;

function safeSelection(value: unknown): AgentJobSelection {
  const selection: AgentJobSelection = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return selection;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!SAFE_FIELDS.has(key) || typeof raw !== "string") continue;
    const text = raw.trim();
    if (!text || text.length > MAX_VALUE) continue;
    selection[key] = text;
  }
  return selection;
}

export interface JobSelectionArgs {
  model?: string;
  selection?: AgentJobSelection;
}

/** Reads `model` and safe `selection` from a job-start command or request body. */
export function jobSelectionArgs(model: unknown, selection: unknown): JobSelectionArgs {
  if (model !== undefined && model !== null && typeof model !== "string")
    throw new Error("model: строка");
  const name = typeof model === "string" ? model.trim() : "";
  if (name.length > MAX_VALUE) throw new Error(`model: не более ${MAX_VALUE} символов`);
  const safe = safeSelection(selection);
  return {
    ...(name ? { model: name } : {}),
    ...(Object.keys(safe).length ? { selection: safe } : {}),
  };
}

/** Merges a role/router base with caller controls; an explicit `model` wins. */
export function mergeJobSelection(
  base: AgentJobSelection | undefined,
  args: JobSelectionArgs,
): AgentJobSelection {
  const selection: AgentJobSelection = { ...base, ...args.selection };
  if (args.model) selection.model = args.model;
  return selection;
}
