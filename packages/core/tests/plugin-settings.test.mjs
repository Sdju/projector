import { describe, expect, test } from "vite-plus/test";
import {
  parsePluginSettingsDocument,
  resolvePluginSettings,
  serializePluginSettingsDocument,
  validatePluginManifest,
  validatePluginSettings,
  validatePluginSettingValue,
} from "../modules/plugins/index.ts";

const sampleFields = [
  {
    id: "endpoint",
    type: "string",
    title: "API endpoint",
    default: "https://example.com",
    maxLength: 200,
    placeholder: "https://...",
  },
  {
    id: "retries",
    type: "integer",
    title: "Повторы",
    default: 2,
    min: 0,
    max: 5,
  },
  {
    id: "mode",
    type: "string",
    title: "Режим",
    default: "fast",
    enum: ["fast", "thorough"],
    enumLabels: ["Быстрый", "Подробный"],
  },
  {
    id: "enabled",
    type: "boolean",
    title: "Автозапуск",
    default: true,
  },
  {
    id: "apiKey",
    type: "secret",
    title: "Ключ API",
    description: "Хранится в защищённом хранилище",
    placeholder: "sk-...",
  },
];

describe("plugin settings schema", () => {
  test("validates declarative settings in manifest alongside another contribution", () => {
    const manifest = validatePluginManifest({
      name: "@example/configurable",
      version: "1.0.0",
      projector: {
        apiVersion: 1,
        contributes: {
          themes: [
            {
              id: "paper",
              title: "Paper",
              mode: "light",
              tokens: "themes/paper.json",
            },
          ],
          settings: sampleFields,
        },
      },
    });
    expect(manifest.projector.contributes.settings).toHaveLength(5);
  });

  test("rejects unknown keys, duplicate ids, invalid defaults and secret defaults", () => {
    expect(() =>
      validatePluginSettings([{ id: "a", type: "string", title: "A", extra: 1 }]),
    ).toThrow(/неизвестные поля/i);

    expect(() =>
      validatePluginSettings([
        { id: "dup", type: "boolean", title: "One" },
        { id: "dup", type: "boolean", title: "Two" },
      ]),
    ).toThrow(/повторяющийся/i);

    expect(() =>
      validatePluginSettings([
        { id: "n", type: "integer", title: "N", min: 1, max: 3, default: 5 },
      ]),
    ).toThrow(/больше максимума/i);

    expect(() =>
      validatePluginSettings([{ id: "tok", type: "secret", title: "Token", default: "leak" }]),
    ).toThrow(/неизвестные поля/i);
  });

  test("resolves saved values over defaults and collects diagnostics for invalid saved entries", () => {
    const fields = validatePluginSettings(sampleFields);
    const resolved = resolvePluginSettings(fields, {
      endpoint: "https://custom.local",
      retries: "not-a-number",
      enabled: false,
      apiKey: "should-be-ignored",
    });
    expect(resolved.values).toEqual({
      endpoint: "https://custom.local",
      retries: 2,
      mode: "fast",
      enabled: false,
    });
    expect(resolved.diagnostics).toHaveLength(1);
    expect(resolved.diagnostics[0]).toMatch(/retries/);
  });

  test("serializes and parses versioned settings document", () => {
    const text = serializePluginSettingsDocument({ retries: 3, mode: "thorough" });
    expect(parsePluginSettingsDocument(text)).toEqual({ retries: 3, mode: "thorough" });
    expect(parsePluginSettingsDocument("{broken")).toBeUndefined();
    expect(parsePluginSettingsDocument('{"version":2,"values":{}}')).toBeUndefined();
  });

  test("rejects writing secret via validatePluginSettingValue", () => {
    const fields = validatePluginSettings(sampleFields);
    const secretField = fields.find((field) => field.id === "apiKey");
    expect(() => validatePluginSettingValue(secretField, "top-secret")).toThrow(/секретом/i);
  });
});
