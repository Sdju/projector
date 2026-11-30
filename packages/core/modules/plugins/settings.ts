import { assertAllowedKeys, assertRecord, assertText } from "./agent.ts";
import { pluginStorageBytes, pluginStorageMaxBytes } from "./storage.ts";

export type PluginSettingType = "string" | "number" | "integer" | "boolean" | "secret";

export type PluginSettingValue = string | number | boolean;

export type PluginSettingsValues = Record<string, PluginSettingValue>;

export interface PluginSettingField {
  id: string;
  type: PluginSettingType;
  title: string;
  description?: string;
  default?: PluginSettingValue;
  enum?: readonly (string | number)[];
  enumLabels?: readonly string[];
  min?: number;
  max?: number;
  maxLength?: number;
  placeholder?: string;
  multiline?: boolean;
}

export interface PluginSecretMeta {
  configured: boolean;
  backend: "keyring" | "file";
}

export interface PluginSettingsState {
  values: PluginSettingsValues;
  secrets: Record<string, PluginSecretMeta>;
  diagnostics: string[];
}

export interface PluginSettingsDocument {
  version: 1;
  values: Record<string, unknown>;
}

export const maxPluginSettings = 50;
export const maxPluginSettingEnumOptions = 50;
export const maxPluginSettingStringLength = 10_000;
export const pluginSettingsDocumentVersion = 1 as const;

const settingIdPattern = /^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/;
const settingTypes: readonly PluginSettingType[] = [
  "string",
  "number",
  "integer",
  "boolean",
  "secret",
];

function allowedKeysForType(type: PluginSettingType): string[] {
  if (type === "secret") return ["id", "type", "title", "description", "placeholder", "maxLength"];
  if (type === "boolean") return ["id", "type", "title", "description", "default"];
  if (type === "number" || type === "integer")
    return [
      "id",
      "type",
      "title",
      "description",
      "default",
      "enum",
      "enumLabels",
      "min",
      "max",
      "placeholder",
    ];
  return [
    "id",
    "type",
    "title",
    "description",
    "default",
    "enum",
    "enumLabels",
    "maxLength",
    "placeholder",
    "multiline",
  ];
}

function isSettingType(value: unknown): value is PluginSettingType {
  return typeof value === "string" && (settingTypes as readonly string[]).includes(value);
}

/** Validates a single non-secret setting value against its declared field schema. */
export function validatePluginSettingValue(
  field: PluginSettingField,
  value: unknown,
): PluginSettingValue {
  if (field.type === "secret") {
    throw new Error(`Настройка ${field.id} является секретом и сохраняется отдельно`);
  }
  if (field.type === "boolean") {
    if (typeof value !== "boolean")
      throw new Error(`Настройка ${field.id}: ожидается логическое значение`);
    return value;
  }
  if (field.type === "number" || field.type === "integer") {
    if (typeof value !== "number" || !Number.isFinite(value))
      throw new Error(`Настройка ${field.id}: ожидается конечное число`);
    if (field.type === "integer" && !Number.isInteger(value))
      throw new Error(`Настройка ${field.id}: ожидается целое число`);
    if (field.min !== undefined && value < field.min)
      throw new Error(`Настройка ${field.id}: значение меньше минимума (${field.min})`);
    if (field.max !== undefined && value > field.max)
      throw new Error(`Настройка ${field.id}: значение больше максимума (${field.max})`);
    if (field.enum && !field.enum.includes(value))
      throw new Error(`Настройка ${field.id}: значение вне списка допустимых вариантов`);
    return value;
  }
  if (typeof value !== "string") throw new Error(`Настройка ${field.id}: ожидается строка`);
  const limit = field.maxLength ?? maxPluginSettingStringLength;
  if (value.length > limit)
    throw new Error(`Настройка ${field.id}: длина строки превышает ${limit} символов`);
  if (field.enum && !field.enum.includes(value))
    throw new Error(`Настройка ${field.id}: значение вне списка допустимых вариантов`);
  return value;
}

/** Validates `projector.contributes.settings` inside a plugin manifest. */
export function validatePluginSettings(value: unknown): PluginSettingField[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("projector.contributes.settings должен быть массивом");
  if (value.length > maxPluginSettings)
    throw new Error(`projector.contributes.settings: не более ${maxPluginSettings} полей`);
  const ids = new Set<string>();
  return value.map((entry) => {
    assertRecord(entry, "Настройка плагина");
    if (!isSettingType(entry.type))
      throw new Error(
        "Настройка плагина: недопустимый тип (string, number, integer, boolean, secret)",
      );
    const type = entry.type;
    assertAllowedKeys(entry, allowedKeysForType(type), "Настройка плагина");
    if (typeof entry.id !== "string" || !settingIdPattern.test(entry.id))
      throw new Error("Настройка плагина: некорректный идентификатор");
    if (ids.has(entry.id)) throw new Error(`Повторяющийся идентификатор настройки: ${entry.id}`);
    ids.add(entry.id);
    assertText(entry.title, "Название настройки плагина", 200);
    if (entry.description !== undefined)
      assertText(entry.description, "Описание настройки плагина", 1000);
    if (entry.placeholder !== undefined)
      assertText(entry.placeholder, "Подсказка настройки плагина", 200);
    if (entry.multiline !== undefined && typeof entry.multiline !== "boolean")
      throw new Error(`Настройка ${entry.id}: multiline должен быть boolean`);
    if (entry.maxLength !== undefined) {
      if (
        typeof entry.maxLength !== "number" ||
        !Number.isInteger(entry.maxLength) ||
        entry.maxLength < 1 ||
        entry.maxLength > maxPluginSettingStringLength
      )
        throw new Error(
          `Настройка ${entry.id}: maxLength должен быть целым от 1 до ${maxPluginSettingStringLength}`,
        );
    }
    if (entry.min !== undefined) {
      if (typeof entry.min !== "number" || !Number.isFinite(entry.min))
        throw new Error(`Настройка ${entry.id}: min должен быть конечным числом`);
      if (type === "integer" && !Number.isInteger(entry.min))
        throw new Error(`Настройка ${entry.id}: min должен быть целым числом`);
    }
    if (entry.max !== undefined) {
      if (typeof entry.max !== "number" || !Number.isFinite(entry.max))
        throw new Error(`Настройка ${entry.id}: max должен быть конечным числом`);
      if (type === "integer" && !Number.isInteger(entry.max))
        throw new Error(`Настройка ${entry.id}: max должен быть целым числом`);
    }
    if (entry.min !== undefined && entry.max !== undefined && entry.min > entry.max)
      throw new Error(`Настройка ${entry.id}: min не может быть больше max`);
    if (entry.enum !== undefined) {
      if (
        !Array.isArray(entry.enum) ||
        entry.enum.length === 0 ||
        entry.enum.length > maxPluginSettingEnumOptions
      )
        throw new Error(
          `Настройка ${entry.id}: enum должен содержать от 1 до ${maxPluginSettingEnumOptions} вариантов`,
        );
      const seen = new Set<string | number>();
      for (const option of entry.enum) {
        if (type === "string" && typeof option !== "string")
          throw new Error(`Настройка ${entry.id}: варианты enum должны быть строками`);
        if (type === "number" && (typeof option !== "number" || !Number.isFinite(option)))
          throw new Error(`Настройка ${entry.id}: варианты enum должны быть числами`);
        if (type === "integer" && (typeof option !== "number" || !Number.isInteger(option)))
          throw new Error(`Настройка ${entry.id}: варианты enum должны быть целыми числами`);
        if (seen.has(option))
          throw new Error(`Настройка ${entry.id}: повторяющийся вариант в enum`);
        seen.add(option);
      }
    }
    if (entry.enumLabels !== undefined) {
      if (
        !entry.enum ||
        !Array.isArray(entry.enumLabels) ||
        entry.enumLabels.length !== entry.enum.length
      )
        throw new Error(`Настройка ${entry.id}: enumLabels должен соответствовать длине enum`);
      for (const label of entry.enumLabels)
        assertText(label, `Подпись enum настройки ${entry.id}`, 200);
    }
    const field = entry as unknown as PluginSettingField;
    if (entry.default !== undefined) validatePluginSettingValue(field, entry.default);
    return field;
  });
}

/**
 * Resolves effective non-secret settings: saved value → schema default → omitted.
 * Invalid saved values are reported in `diagnostics` and fall back to default without mutating disk.
 */
export function resolvePluginSettings(
  fields: readonly PluginSettingField[],
  saved: Record<string, unknown> = {},
): { values: PluginSettingsValues; diagnostics: string[] } {
  const values: PluginSettingsValues = {};
  const diagnostics: string[] = [];
  for (const field of fields) {
    if (field.type === "secret") continue;
    if (Object.hasOwn(saved, field.id) && saved[field.id] !== undefined) {
      try {
        values[field.id] = validatePluginSettingValue(field, saved[field.id]);
        continue;
      } catch (error) {
        diagnostics.push(
          error instanceof Error ? error.message : `Некорректное сохранённое значение ${field.id}`,
        );
      }
    }
    if (field.default !== undefined) values[field.id] = field.default;
  }
  return { values, diagnostics };
}

/** Parses `plugins/data/<key>/settings.json`; returns `undefined` on malformed/unsupported document. */
export function parsePluginSettingsDocument(text: string): Record<string, unknown> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const doc = parsed as Record<string, unknown>;
  if (doc.version !== pluginSettingsDocumentVersion) return undefined;
  if (!doc.values || typeof doc.values !== "object" || Array.isArray(doc.values)) return undefined;
  return { ...(doc.values as Record<string, unknown>) };
}

export function serializePluginSettingsDocument(values: Record<string, unknown>): string {
  const text = `${JSON.stringify({ version: pluginSettingsDocumentVersion, values }, null, 2)}\n`;
  if (pluginStorageBytes(text) > pluginStorageMaxBytes)
    throw new Error(`Настройки плагина ограничены ${pluginStorageMaxBytes} байтами`);
  return text;
}
