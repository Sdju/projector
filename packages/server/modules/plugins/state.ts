import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import { createJsonStore, InvalidJsonDataError, setAsideBroken } from "../atomic-files/index.ts";

export interface StoredPluginState {
  enabled: boolean;
  version?: string;
  /** Content hash the user confirmed for an agent plugin; themes do not need one. */
  trustedHash?: string;
  /** The local folder the package was installed from, for rebuilding it in place. */
  source?: string;
  origin?:
    | { kind: "npm"; spec: string; integrity?: string }
    | { kind: "git"; url: string; ref?: string; path?: string; commit: string };
}

export type PluginState = Record<string, StoredPluginState>;

export function statePath(): string {
  return join(dataDir(), "plugins.json");
}

const MAX_STATE_BYTES = 1_000_000;

function readOrigin(value: unknown): StoredPluginState["origin"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const origin = value as Record<string, unknown>;
  if (origin.kind === "npm" && typeof origin.spec === "string")
    return {
      kind: "npm",
      spec: origin.spec,
      integrity: typeof origin.integrity === "string" ? origin.integrity : undefined,
    };
  if (
    origin.kind === "git" &&
    typeof origin.url === "string" &&
    typeof origin.commit === "string" &&
    /^[a-f0-9]{40}$/i.test(origin.commit)
  )
    return {
      kind: "git",
      url: origin.url,
      commit: origin.commit,
      ref: typeof origin.ref === "string" ? origin.ref : undefined,
      path: typeof origin.path === "string" ? origin.path : undefined,
    };
  return undefined;
}

const store = createJsonStore<PluginState>({
  file: statePath,
  empty: () => ({}),
  onReadBroken: async ({ file }) => {
    await setAsideBroken(file).catch(() => undefined);
    console.warn("Плагины: файл состояния повреждён и отложен");
    return {};
  },
  serialize: (state) => `${JSON.stringify({ plugins: state }, null, 2)}\n`,
  parse: (value, text) => {
    if (text.length > MAX_STATE_BYTES)
      throw new InvalidJsonDataError("Файл состояния плагинов слишком большой");
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new InvalidJsonDataError("Некорректное состояние плагинов");
    const record = value as Record<string, unknown>;
    const source =
      "plugins" in record && record.plugins && typeof record.plugins === "object"
        ? (record.plugins as Record<string, unknown>)
        : record;
    const state: PluginState = {};
    for (const [id, entry] of Object.entries(source)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.enabled === "boolean")
        state[id] = {
          enabled: item.enabled,
          version: typeof item.version === "string" ? item.version : undefined,
          trustedHash: typeof item.trustedHash === "string" ? item.trustedHash : undefined,
          source: typeof item.source === "string" && item.source.trim() ? item.source : undefined,
          origin: readOrigin(item.origin),
        };
    }
    return state;
  },
});

export async function readState(): Promise<PluginState> {
  return store.read();
}

/** Writes are serialized per file: discovery and an enable action may run at the same time. */
export async function updateState(id: string, value: StoredPluginState): Promise<void> {
  await store.update((state) => {
    state[id] = value;
  });
}

export async function deleteState(id: string): Promise<void> {
  await store.update((state) => {
    delete state[id];
  });
}
