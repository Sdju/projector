import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import { createJsonStore, InvalidJsonDataError } from "../atomic-files/index.ts";

/** Единый файл пользовательских настроек: `$XDG_DATA_HOME/projector/settings.json`. */
export const settingsFile = () => join(dataDir(), "settings.json");

interface SettingsDocument {
  version: 1;
  [section: string]: unknown;
}

function parseDocument(raw: unknown): SettingsDocument {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new InvalidJsonDataError("Invalid settings file structure");
  }
  if (!("version" in raw) || raw.version !== 1) throw new Error("Неизвестная версия settings.json");
  return raw as SettingsDocument;
}

const rootStore = createJsonStore<SettingsDocument>({
  file: settingsFile,
  empty: () => ({ version: 1 }),
  parse: parseDocument,
});

export function settingsSection<T>(key: string, normalize: (value: unknown) => T) {
  async function set(value: T) {
    await rootStore.update((doc) => {
      doc[key] = value;
    });
    return value;
  }

  async function update(change: (current: T) => T) {
    const doc = await rootStore.update((doc) => {
      doc[key] = change(normalize(doc[key]));
    });
    return doc[key] as T;
  }

  return { read: async () => normalize((await rootStore.read())[key]), set, update };
}
