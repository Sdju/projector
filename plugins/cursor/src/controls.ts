import type { AgentControl } from "./api.ts";

type Raw = Record<string, unknown>;
type ControlOption = AgentControl["options"][number];

const asText = (value: unknown) => (typeof value === "string" ? value : "");

/** Labels when Grok omits `label` on a reasoning effort entry. */
const EFFORT_LABELS: Record<string, string> = {
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "X-High",
  max: "Max",
};

/** Fallback menu when `supportsReasoningEffort` is set but `reasoningEfforts` is empty. */
const BUILT_IN_EFFORTS = ["minimal", "low", "medium", "high", "xhigh"] as const;

/**
 * Effort choices from a model's `_meta` (`supportsReasoningEffort` + `reasoningEfforts`),
 * matching Orca's `grokModelEfforts`.
 */
export function effortsFromModelMeta(meta: unknown): {
  options: ControlOption[];
  current?: string;
} {
  const row = (meta ?? {}) as Raw;
  if (row.supportsReasoningEffort !== true) return { options: [] };
  const options: ControlOption[] = [];
  let reported: string | undefined;
  let recommended: string | undefined;
  const listed = Array.isArray(row.reasoningEfforts) ? row.reasoningEfforts : [];
  for (const raw of listed) {
    if (typeof raw === "string" && raw) {
      options.push({ value: raw, name: EFFORT_LABELS[raw] ?? raw });
      if (raw === row.reasoningEffort) reported ??= raw;
      continue;
    }
    const entry = (raw ?? {}) as Raw;
    const value = asText(entry.value);
    const id = asText(entry.id) || value;
    if (!id) continue;
    options.push({
      value: id,
      name: asText(entry.label) || EFFORT_LABELS[id] || EFFORT_LABELS[value] || id,
      ...(asText(entry.description) ? { description: asText(entry.description) } : {}),
    });
    if ((value && value === row.reasoningEffort) || id === row.reasoningEffort) reported ??= id;
    if (entry.default === true) recommended ??= id;
  }
  if (!options.length) {
    for (const value of BUILT_IN_EFFORTS)
      options.push({ value, name: EFFORT_LABELS[value] ?? value });
    if (typeof row.reasoningEffort === "string")
      reported = options.find((option) => option.value === row.reasoningEffort)?.value;
  }
  const current = row.reasoningEffort === undefined ? recommended : (reported ?? recommended);
  return { options, ...(current ? { current } : {}) };
}

/**
 * Attaches per-model effort menus from `models.availableModels[]._meta` and synthesizes a live
 * `reasoning_effort` control when Grok omitted `thought_level` for the current model.
 */
function enrichModelEfforts(controls: AgentControl[], session: unknown): AgentControl[] {
  const models = ((session ?? {}) as Raw).models as Raw | undefined;
  const available = Array.isArray(models?.availableModels) ? (models.availableModels as Raw[]) : [];
  const byId = new Map(
    available.flatMap((model) => {
      const id = asText(model.modelId);
      return id ? [[id, model] as const] : [];
    }),
  );

  let next = available.length
    ? controls.map((control) => {
        if (control.category !== "model") return control;
        return {
          ...control,
          options: control.options.map((option) => {
            const model = byId.get(option.value);
            if (!model) return option;
            const { options: efforts, current: effortDefault } = effortsFromModelMeta(model._meta);
            return efforts.length
              ? {
                  ...option,
                  efforts,
                  effortId: "reasoning_effort",
                  ...(effortDefault ? { effortDefault } : {}),
                }
              : option;
          }),
        };
      })
    : controls;

  if (next.some((control) => control.category === "effort")) return next;

  const modelControl = next.find((control) => control.category === "model");
  const currentId = modelControl?.current || asText(models?.currentModelId);
  const fromMeta = byId.has(currentId)
    ? effortsFromModelMeta(byId.get(currentId)?._meta)
    : undefined;
  const preserved = modelControl?.options.find((option) => option.value === currentId);
  const options = fromMeta?.options.length ? fromMeta.options : (preserved?.efforts ?? []);
  const current = fromMeta?.options.length ? fromMeta.current : preserved?.effortDefault;
  if (!options.length) return next;
  next = [
    ...next,
    {
      id: preserved?.effortId ?? "reasoning_effort",
      category: "effort",
      name: "Effort",
      current:
        current && options.some((option) => option.value === current) ? current : options[0]!.value,
      options,
      via: "config",
    },
  ];
  return next;
}

/**
 * Grok-specific control rewrite: Fast without `category` stays a flag chip, and model options
 * carry `_meta.reasoningEfforts` for the composer.
 */
export function normalizeGrokControls(controls: AgentControl[], session: unknown): AgentControl[] {
  const withFast = controls.map((control) =>
    control.id === "fast" && control.category === "other"
      ? { ...control, category: "flag" as const }
      : control,
  );
  return enrichModelEfforts(withFast, session);
}
