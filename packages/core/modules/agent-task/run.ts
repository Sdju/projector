/**
 * Model and knobs a subagent runs with. Agents name them differently; the chat stores one pair.
 */

export type AgentTaskRun = {
  /** The model as the agent names it. */
  model?: string;
  /** Compact knobs besides the model: effort, thinking, fast, read-only. */
  params?: string;
};

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function firstText(row: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const text = textOf(row[key]);
    if (text && text !== "unspecified" && text !== "default") return text;
  }
  return "";
}

function isOn(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    return text === "true" || text === "1" || text === "on" || text === "yes";
  }
  return false;
}

const EFFORT_KEYS = [
  "effort",
  "reasoning_effort",
  "reasoningEffort",
  "thought_level",
  "thoughtLevel",
  "thinking",
  "thinking_level",
  "thinkingLevel",
] as const;

const KNOB_KEYS = [
  ...EFFORT_KEYS,
  "fast",
  "fastMode",
  "fast_mode",
  "readonly",
  "read_only",
  "readOnly",
] as const;

function fromFields(row: Record<string, unknown>): AgentTaskRun {
  const model = firstText(row, ["model", "modelId", "model_id", "modelName", "model_name"]);
  const effort = firstText(row, EFFORT_KEYS);
  const parts: string[] = [];
  if (effort && !/^(off|none|false)$/i.test(effort)) parts.push(effort);
  if (isOn(row.fast) || isOn(row.fastMode) || isOn(row.fast_mode)) parts.push("fast");
  if (isOn(row.readonly) || isOn(row.read_only) || isOn(row.readOnly)) parts.push("только чтение");
  return {
    ...(model ? { model } : {}),
    ...(parts.length ? { params: parts.join(" · ") } : {}),
  };
}

function nestedOf(row: Record<string, unknown>): Record<string, unknown> | undefined {
  const meta = recordOf(row._meta);
  return recordOf(row.subagentInput) ?? recordOf(meta?.subagentInput) ?? recordOf(row.rawInput);
}

/** Whether the input explicitly mentions any knob (even turning it off), so parent knobs must not override it. */
export function hasTaskKnobs(value: unknown): boolean {
  const row = recordOf(value);
  if (!row) return false;
  const nested = nestedOf(row);
  return KNOB_KEYS.some((key) => row[key] !== undefined || nested?.[key] !== undefined);
}

/** Prefer the explicit run; fill blanks from the fallback (the parent session, say). */
export function mergeTaskRun(primary: AgentTaskRun, fallback: AgentTaskRun = {}): AgentTaskRun {
  return {
    ...(primary.model || fallback.model ? { model: primary.model || fallback.model } : {}),
    ...(primary.params || fallback.params ? { params: primary.params || fallback.params } : {}),
  };
}

/**
 * Reads a model id and knobs from a tool's input, `_meta.subagentInput`, or a similar object.
 * Unknown shapes yield an empty run: the caller may then inherit the parent session.
 */
export function taskRunFromUnknown(value: unknown): AgentTaskRun {
  const row = recordOf(value);
  if (!row) return {};
  const nested = nestedOf(row);
  return mergeTaskRun(fromFields(row), nested ? fromFields(nested) : {});
}

/** Fields to spread onto an `AgentTask` / patch when a run is known. */
export function taskRunFields(run: AgentTaskRun): AgentTaskRun {
  return {
    ...(run.model ? { model: run.model } : {}),
    ...(run.params ? { params: run.params } : {}),
  };
}
