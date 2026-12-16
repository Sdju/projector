import type {
  AgentControl,
  AgentControlCategory,
  AgentControlOption,
  AgentSelection,
} from "../../agent/index.ts";
import type { AcpConnection } from "./acp-client.ts";

type Raw = Record<string, unknown>;

/** Optional agent rewrite of the plain ACP controls (per-model menus, id quirks, …). */
export type NormalizeControls = (controls: AgentControl[], session: unknown) => AgentControl[];

const CATEGORIES: Record<string, AgentControlCategory> = {
  model: "model",
  thought_level: "effort",
  mode: "mode",
  model_config: "flag",
};

const asText = (value: unknown) => (typeof value === "string" ? value : "");

function currentOf(row: Raw): string {
  const value = row.currentValue;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  return asText(value);
}

/** ACP select options are flat or grouped (`{ group, name, options }`). */
function flattenOptions(options: unknown, group?: string): AgentControlOption[] {
  if (!Array.isArray(options)) return [];
  return options.flatMap((item): AgentControlOption[] => {
    const row = (item ?? {}) as Raw;
    if (Array.isArray(row.options)) {
      const name = asText(row.group) || asText(row.name) || group;
      return flattenOptions(row.options, name || undefined);
    }
    const value = asText(row.value);
    if (!value) return [];
    return [
      {
        value,
        name: asText(row.name) || value,
        ...(asText(row.description) ? { description: asText(row.description) } : {}),
        ...(group ? { group } : {}),
      },
    ];
  });
}

function booleanOptions(row: Raw): AgentControlOption[] {
  const on = asText(row.name) || "Да";
  return [
    { value: "true", name: on },
    { value: "false", name: "Выкл" },
  ];
}

function fromConfigOptions(list: unknown): AgentControl[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((item): AgentControl[] => {
    const row = (item ?? {}) as Raw;
    const id = asText(row.id);
    if (!id) return [];
    const type = asText(row.type);
    const boolean = type === "boolean";
    const options = boolean
      ? booleanOptions(row)
      : type === "select"
        ? flattenOptions(row.options)
        : [];
    if (!options.length) return [];
    return [
      {
        id,
        category: CATEGORIES[asText(row.category)] ?? (boolean ? "flag" : "other"),
        name: asText(row.name) || id,
        ...(asText(row.description) ? { description: asText(row.description) } : {}),
        current: currentOf(row),
        options,
        via: "config",
        ...(boolean ? { boolean: true as const } : {}),
      },
    ];
  });
}

/** Older agents report `models`/`modes` instead of (or next to) `configOptions`. */
function legacyControls(result: Raw, known: AgentControl[]): AgentControl[] {
  const controls: AgentControl[] = [];
  const models = result.models as Raw | undefined;
  if (models && Array.isArray(models.availableModels) && !known.some((c) => c.category === "model"))
    controls.push({
      id: "model",
      category: "model",
      name: "Модель",
      current: asText(models.currentModelId),
      options: (models.availableModels as Raw[]).flatMap((model) =>
        asText(model.modelId)
          ? [
              {
                value: asText(model.modelId),
                name: asText(model.name) || asText(model.modelId),
                ...(asText(model.description) ? { description: asText(model.description) } : {}),
              },
            ]
          : [],
      ),
      via: "model",
    });
  const modes = result.modes as Raw | undefined;
  if (modes && Array.isArray(modes.availableModes) && !known.some((c) => c.category === "mode"))
    controls.push({
      id: "mode",
      category: "mode",
      name: "Режим",
      current: asText(modes.currentModeId),
      options: (modes.availableModes as Raw[]).flatMap((mode) =>
        asText(mode.id)
          ? [
              {
                value: asText(mode.id),
                name: asText(mode.name) || asText(mode.id),
                ...(asText(mode.description) ? { description: asText(mode.description) } : {}),
              },
            ]
          : [],
      ),
      via: "mode",
    });
  return controls.filter((control) => control.options.length);
}

const ORDER: AgentControlCategory[] = ["model", "effort", "flag", "mode", "other"];

function sorted(controls: AgentControl[]): AgentControl[] {
  return ORDER.flatMap((category) => controls.filter((control) => control.category === category));
}

/** The controls of a `session/new` or `session/load` response, model first, then effort. */
export function controlsFromSession(result: unknown): AgentControl[] {
  const row = (result ?? {}) as Raw;
  const config = fromConfigOptions(row.configOptions);
  return sorted([...config, ...legacyControls(row, config)]);
}

/**
 * Plain ACP controls, then the agent's optional rewrite (catalogs, id quirks), then category order.
 */
export function resolveSessionControls(
  result: unknown,
  normalize?: NormalizeControls,
): AgentControl[] {
  const base = controlsFromSession(result);
  return normalize ? sorted(normalize(base, result)) : base;
}

/** Marks `selection` as the current option of matching controls, without dropping unknown choices. */
export function selectControls(
  controls: AgentControl[],
  selection: AgentSelection,
): AgentControl[] {
  return controls.map((control) => {
    const chosen = selection[control.id];
    return chosen && control.options.some((option) => option.value === chosen)
      ? { ...control, current: chosen }
      : control;
  });
}

/** The id of the model the controls select, as the agent names it. */
export function modelIdOf(controls: AgentControl[]): string {
  return controls.find((control) => control.category === "model")?.current ?? "";
}

export function shownModel(controls: AgentControl[]): string {
  const model = controls.find((control) => control.category === "model");
  if (!model) return "";
  return model.options.find((option) => option.value === model.current)?.name ?? model.current;
}

/**
 * The model and knobs the session actually runs with, for stamping onto a subagent that did
 * not name its own. Effort and on-flags only: chat mode is not a model parameter.
 */
export function taskRunFromControls(controls: AgentControl[]): { model?: string; params?: string } {
  const model = shownModel(controls);
  const parts: string[] = [];
  for (const control of controls) {
    if (control.category !== "effort" && control.category !== "flag") continue;
    if (!control.current) continue;
    if (control.boolean && control.current !== "true") continue;
    if (
      !control.boolean &&
      /^(false|0|off|none|default|unspecified)$/i.test(control.current.trim())
    )
      continue;
    const option = control.options.find((item) => item.value === control.current);
    const label = option?.name || control.current;
    if (!label || /^(выкл|off|none)$/i.test(label.trim())) continue;
    parts.push(label);
  }
  return {
    ...(model ? { model } : {}),
    ...(parts.length ? { params: parts.join(" · ") } : {}),
  };
}

/** Copies per-model `efforts` from a previous catalog when `set_config_option` omits `models`. */
function preserveModelEfforts(controls: AgentControl[], previous: AgentControl[]): AgentControl[] {
  const prevModel = previous.find((control) => control.category === "model");
  if (!prevModel) return controls;
  const prevById = new Map(prevModel.options.map((option) => [option.value, option] as const));
  return controls.map((control) => {
    if (control.category !== "model") return control;
    return {
      ...control,
      options: control.options.map((option) => {
        const prev = prevById.get(option.value);
        if (!prev?.efforts?.length) return option;
        return {
          ...option,
          efforts: prev.efforts,
          ...(prev.effortId ? { effortId: prev.effortId } : {}),
          ...(prev.effortDefault ? { effortDefault: prev.effortDefault } : {}),
        };
      }),
    };
  });
}

/**
 * Applies the user's choices to a fresh session. Changing the model can change the options of
 * the others (effort levels may depend on the model), so the controls are re-read from every
 * `set_config_option` answer. A refused value is skipped: the turn still runs with the agent's own.
 */
export async function applySelection(
  connection: AcpConnection,
  sessionId: string,
  controls: AgentControl[],
  selection: AgentSelection,
  normalize?: NormalizeControls,
): Promise<AgentControl[]> {
  let current = controls;
  for (const category of ORDER) {
    // Re-read from the live list each category: a model change can add knobs that were absent
    // from the original snapshot (e.g. thought_level after switching to a reasoning model).
    for (const control of current.filter((item) => item.category === category)) {
      const wanted = selection[control.id];
      const live = current.find((item) => item.id === control.id);
      if (!wanted || !live || wanted === live.current) continue;
      if (!live.options.some((option) => option.value === wanted)) continue;
      try {
        if (live.via === "config") {
          const answer = (await connection.request("session/set_config_option", {
            sessionId,
            configId: live.id,
            value: live.boolean ? wanted === "true" : wanted,
          })) as Raw | undefined;
          const updated = fromConfigOptions(answer?.configOptions);
          if (updated.length) {
            const merged = preserveModelEfforts(
              [...updated, ...current.filter((item) => item.via !== "config")],
              current,
            );
            current = sorted(normalize?.(merged, answer ?? {}) ?? merged);
          } else {
            const next = withCurrent(current, live.id, wanted);
            current = normalize ? sorted(normalize(next, answer ?? {})) : next;
          }
        } else {
          await connection.request(
            live.via === "model" ? "session/set_model" : "session/set_mode",
            {
              sessionId,
              ...(live.via === "model" ? { modelId: wanted } : { modeId: wanted }),
            },
          );
          const next = withCurrent(current, live.id, wanted);
          current = normalize ? sorted(normalize(next, {})) : next;
        }
      } catch {
        /* The agent refused this value; keep its own. */
      }
    }
  }
  return current;
}

function withCurrent(controls: AgentControl[], id: string, value: string): AgentControl[] {
  return controls.map((control) => (control.id === id ? { ...control, current: value } : control));
}
