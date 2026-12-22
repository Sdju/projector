import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import {
  isAgentPresetId,
  normalizeAgentPreset,
  type AgentPreset,
  type AgentPresetSettings,
} from "@ai-projector/core/modules/agent-preset/index.ts";
import { createJsonStore, InvalidJsonDataError } from "../atomic-files/index.ts";

/** Where the user's own presets live: `$XDG_DATA_HOME/projector/agent/presets.json`. */
export const presetsFile = () => join(dataDir(), "agent", "presets.json");

interface Stored {
  version: 1;
  presets: AgentPreset[];
}

const empty = (): Stored => ({ version: 1, presets: [] });

class PartialPresetsError extends InvalidJsonDataError {
  readonly state: Stored;

  constructor(state: Stored) {
    super("Invalid or duplicate preset entries");
    this.state = state;
  }
}

function recoverPresets({ error }: { error: unknown }): Stored {
  return error instanceof PartialPresetsError ? error.state : empty();
}

function stateOf(raw: unknown): Stored {
  const data = raw as { presets?: unknown } | null;
  if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.presets)) {
    throw new InvalidJsonDataError("Invalid presets file structure");
  }
  const presets: AgentPreset[] = [];
  for (const item of data.presets) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const id = (item as { id?: unknown }).id;
    if (!isAgentPresetId(id)) continue;
    const preset = normalizeAgentPreset(item);
    if (!preset || presets.some((known) => known.id === id)) continue;
    presets.push({ id, ...preset });
  }
  const state: Stored = { version: 1, presets };
  if (presets.length !== data.presets.length) throw new PartialPresetsError(state);
  return state;
}

const store = createJsonStore<Stored>({
  file: presetsFile,
  empty,
  parse: stateOf,
  onReadBroken: recoverPresets,
  recoverBeforeUpdate: recoverPresets,
  brokenError: "Файл глобальных пресетов повреждён",
});

function newPresetId(existing: readonly AgentPreset[]): string {
  for (;;) {
    const id = `preset-${randomBytes(4).toString("hex")}`;
    if (!existing.some((preset) => preset.id === id)) return id;
  }
}

export async function presetSettings(): Promise<AgentPresetSettings> {
  return { presets: (await store.read()).presets, file: store.file() };
}

export async function createPreset(value: unknown): Promise<AgentPresetSettings> {
  const preset = normalizeAgentPreset(value);
  if (!preset) throw new Error("Некорректный пресет: укажите название и текст или форму");
  const state = await store.update((current) => {
    current.presets = [...current.presets, { id: newPresetId(current.presets), ...preset }];
  });
  return { presets: state.presets, file: store.file() };
}

export async function savePreset(id: string, value: unknown): Promise<AgentPresetSettings> {
  if (!isAgentPresetId(id)) throw new Error(`Неизвестный пресет: ${String(id)}`);
  const preset = normalizeAgentPreset(value);
  if (!preset) throw new Error("Некорректный пресет: укажите название и текст или форму");
  const state = await store.update(
    (current) => {
      if (!current.presets.some((item) => item.id === id))
        throw new Error(`Неизвестный пресет: ${String(id)}`);
      current.presets = current.presets.map((item) => (item.id === id ? { id, ...preset } : item));
    },
    { onBroken: "reject" },
  );
  return { presets: state.presets, file: store.file() };
}

export async function deletePreset(id: string): Promise<AgentPresetSettings> {
  if (!isAgentPresetId(id)) throw new Error(`Неизвестный пресет: ${String(id)}`);
  const state = await store.update(
    (current) => {
      if (!current.presets.some((item) => item.id === id))
        throw new Error(`Неизвестный пресет: ${String(id)}`);
      current.presets = current.presets.filter((item) => item.id !== id);
    },
    { onBroken: "reject" },
  );
  return { presets: state.presets, file: store.file() };
}
