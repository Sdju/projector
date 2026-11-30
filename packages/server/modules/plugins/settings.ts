import { lstat, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  maxPluginSettingStringLength,
  parsePluginSettingsDocument,
  pluginPackageKey,
  pluginStorageMaxBytes,
  resolvePluginSettings,
  serializePluginSettingsDocument,
  validatePluginSettingValue,
  type PluginSecretMeta,
  type PluginSettingField,
  type PluginSettingsState,
} from "@ai-projector/core/modules/plugins/index.ts";
import { setAsideBroken, withFileLock, writeFileAtomic } from "../atomic-files/index.ts";
import { vault } from "../secrets/index.ts";
import { pluginsDataDirectory, pluginsDirectory } from "./directory.ts";
import {
  PluginStorageLimitError,
  PluginStoragePathError,
  pluginStorageDirectory,
} from "./storage.ts";

export interface PluginSettingsPatch {
  values?: Record<string, unknown>;
  secrets?: Record<string, unknown>;
}

export function pluginSettingsFile(name: string): string {
  return join(pluginStorageDirectory(name), "settings.json");
}

export function pluginSecretsFile(name: string): string {
  return join(pluginStorageDirectory(name), "secrets.json");
}

function secretAccount(name: string, fieldId: string): string {
  return `plugin:${pluginPackageKey(name)}:${fieldId}`;
}

async function ensureDirectory(path: string): Promise<void> {
  try {
    const stats = await lstat(path);
    if (stats.isSymbolicLink() || !stats.isDirectory()) throw new PluginStoragePathError();
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await mkdir(path);
  const stats = await lstat(path);
  if (stats.isSymbolicLink() || !stats.isDirectory()) throw new PluginStoragePathError();
}

async function directoryExists(path: string): Promise<boolean> {
  try {
    const stats = await lstat(path);
    if (stats.isSymbolicLink() || !stats.isDirectory()) throw new PluginStoragePathError();
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function ensurePackageDataDirectory(name: string): Promise<void> {
  await mkdir(pluginsDirectory(), { recursive: true });
  await ensureDirectory(pluginsDataDirectory());
  await ensureDirectory(pluginStorageDirectory(name));
}

async function hasPackageDataDirectory(name: string): Promise<boolean> {
  if (!(await directoryExists(pluginsDataDirectory()))) return false;
  return directoryExists(pluginStorageDirectory(name));
}

async function readRawSettings(name: string): Promise<Record<string, unknown>> {
  if (!(await hasPackageDataDirectory(name))) return {};
  const file = pluginSettingsFile(name);
  let text: string;
  try {
    const stats = await lstat(file);
    if (stats.isSymbolicLink() || !stats.isFile())
      throw new PluginStoragePathError("Файл настроек плагина недоступен");
    if (stats.size > pluginStorageMaxBytes) throw new PluginStorageLimitError();
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  const values = parsePluginSettingsDocument(text);
  if (values) return values;
  await setAsideBroken(file);
  console.warn(`Плагины: ${name}: файл настроек повреждён и отложен`);
  return {};
}

async function readFallbackSecrets(name: string): Promise<Record<string, string>> {
  if (!(await hasPackageDataDirectory(name))) return {};
  const file = pluginSecretsFile(name);
  let text: string;
  try {
    const stats = await lstat(file);
    if (stats.isSymbolicLink() || !stats.isFile())
      throw new PluginStoragePathError("Файл секретов плагина недоступен");
    if (stats.size > pluginStorageMaxBytes) throw new PluginStorageLimitError();
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const result: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === "string" && value.length > 0) result[key] = value;
      }
      return result;
    }
  } catch {
    // Damaged file is set aside below.
  }
  await setAsideBroken(file);
  console.warn(`Плагины: ${name}: файл секретов повреждён и отложен`);
  return {};
}

async function writeFallbackSecrets(name: string, secrets: Record<string, string>): Promise<void> {
  await ensurePackageDataDirectory(name);
  const text = `${JSON.stringify(secrets, null, 2)}\n`;
  if (Buffer.byteLength(text, "utf8") > pluginStorageMaxBytes) throw new PluginStorageLimitError();
  await writeFileAtomic(pluginSecretsFile(name), text, { mode: 0o600 });
}

async function readSecretMetadata(
  name: string,
  fields: readonly PluginSettingField[],
): Promise<Record<string, PluginSecretMeta>> {
  const secretFields = fields.filter((field) => field.type === "secret");
  if (!secretFields.length) return {};
  const storage = await vault.storage();
  const result: Record<string, PluginSecretMeta> = {};
  if (storage.backend === "keyring") {
    for (const field of secretFields) {
      const value = await vault.get(secretAccount(name, field.id)).catch(() => undefined);
      result[field.id] = {
        configured: typeof value === "string" && value.length > 0,
        backend: "keyring",
      };
    }
    return result;
  }
  const fallback = await withFileLock(pluginSecretsFile(name), () => readFallbackSecrets(name));
  for (const field of secretFields) {
    result[field.id] = {
      configured: typeof fallback[field.id] === "string" && fallback[field.id]!.length > 0,
      backend: "file",
    };
  }
  return result;
}

/** Reads resolved non-secret settings and secret presence metadata (never raw secret values). */
export async function readPluginSettings(
  name: string,
  fields: readonly PluginSettingField[],
): Promise<PluginSettingsState> {
  const raw = await withFileLock(pluginSettingsFile(name), () => readRawSettings(name));
  const { values, diagnostics } = resolvePluginSettings(fields, raw);
  const secrets = await readSecretMetadata(name, fields);
  return { values, secrets, diagnostics };
}

/** Validates and persists a partial settings/secrets update, returning the fresh state. */
export async function writePluginSettings(
  name: string,
  fields: readonly PluginSettingField[],
  patch: PluginSettingsPatch,
): Promise<PluginSettingsState> {
  const byId = new Map(fields.map((field) => [field.id, field]));

  if (patch.values !== undefined) {
    if (!patch.values || typeof patch.values !== "object" || Array.isArray(patch.values))
      throw new Error("Поле values должно быть объектом");
    const validated: Record<string, unknown> = {};
    for (const [id, value] of Object.entries(patch.values)) {
      const field = byId.get(id);
      if (!field) throw new Error(`Неизвестная настройка плагина: ${id}`);
      if (value === undefined || value === null) {
        validated[id] = undefined;
      } else {
        validated[id] = validatePluginSettingValue(field, value);
      }
    }
    const file = pluginSettingsFile(name);
    await withFileLock(file, async () => {
      await ensurePackageDataDirectory(name);
      const current = await readRawSettings(name);
      for (const [id, value] of Object.entries(validated)) {
        if (value === undefined) delete current[id];
        else current[id] = value;
      }
      const text = serializePluginSettingsDocument(current);
      await writeFileAtomic(file, text, { mode: 0o600 });
    });
  }

  if (patch.secrets !== undefined) {
    if (!patch.secrets || typeof patch.secrets !== "object" || Array.isArray(patch.secrets))
      throw new Error("Поле secrets должно быть объектом");
    const updates: { field: PluginSettingField; value: string | null }[] = [];
    for (const [id, raw] of Object.entries(patch.secrets)) {
      const field = byId.get(id);
      if (!field || field.type !== "secret") throw new Error(`Неизвестный секрет плагина: ${id}`);
      if (raw === null || raw === "") {
        updates.push({ field, value: null });
      } else if (typeof raw === "string") {
        const limit = field.maxLength ?? maxPluginSettingStringLength;
        if (raw.length > limit) throw new Error(`Секрет ${id}: длина превышает ${limit} символов`);
        updates.push({ field, value: raw });
      } else {
        throw new Error(`Секрет ${id}: ожидается строка или null`);
      }
    }
    if (updates.length) {
      const storage = await vault.storage();
      if (storage.backend === "keyring") {
        for (const { field, value } of updates) {
          const account = secretAccount(name, field.id);
          if (value === null) await vault.delete(account);
          else await vault.set(account, `Projector plugin ${name}: ${field.title}`, value);
        }
      } else {
        await withFileLock(pluginSecretsFile(name), async () => {
          const current = await readFallbackSecrets(name);
          for (const { field, value } of updates) {
            if (value === null) delete current[field.id];
            else current[field.id] = value;
          }
          await writeFallbackSecrets(name, current);
        });
      }
    }
  }

  return readPluginSettings(name, fields);
}

/** Server-only read of a declared secret field value. Never expose this over browser HTTP routes. */
export async function readPluginSecretValue(
  name: string,
  fields: readonly PluginSettingField[],
  fieldId: string,
): Promise<string | undefined> {
  const field = fields.find((item) => item.id === fieldId);
  if (!field || field.type !== "secret") return undefined;
  const storage = await vault.storage();
  if (storage.backend === "keyring") {
    return vault.get(secretAccount(name, fieldId)).catch(() => undefined);
  }
  const fallback = await withFileLock(pluginSecretsFile(name), () => readFallbackSecrets(name));
  return fallback[fieldId];
}

/** Cleans up keyring entries for declared secret fields when a managed plugin is removed. */
export async function removePluginSecrets(
  name: string,
  fields: readonly PluginSettingField[],
): Promise<void> {
  const secretFields = fields.filter((field) => field.type === "secret");
  if (!secretFields.length) return;
  const storage = await vault.storage();
  if (storage.backend !== "keyring") return;
  for (const field of secretFields) {
    await vault.delete(secretAccount(name, field.id)).catch(() => undefined);
  }
}
