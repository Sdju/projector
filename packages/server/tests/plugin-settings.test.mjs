import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { validatePluginSettings } from "@ai-projector/core/modules/plugins/index.ts";
import {
  pluginSecretsFile,
  pluginSettingsFile,
  readPluginSecretValue,
  readPluginSettings,
  removePluginStorage,
  writePluginSettings,
} from "../modules/plugins/index.ts";

const fields = validatePluginSettings([
  { id: "url", type: "string", title: "URL", default: "https://api.example" },
  { id: "limit", type: "integer", title: "Лимит", default: 10, min: 1, max: 100 },
  { id: "verbose", type: "boolean", title: "Подробно", default: false },
  { id: "token", type: "secret", title: "Токен" },
]);

let dataHome = "";
const previousDataHome = process.env.XDG_DATA_HOME;

beforeEach(async () => {
  dataHome = await mkdtemp(join(tmpdir(), "projector-plugin-settings-"));
  process.env.XDG_DATA_HOME = dataHome;
});

afterEach(async () => {
  if (previousDataHome === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = previousDataHome;
  await rm(dataHome, { recursive: true, force: true });
});

describe("server plugin settings and secrets", () => {
  test("reads defaults before any write and leaves no files on disk", async () => {
    const state = await readPluginSettings("@example/demo", fields);
    expect(state).toEqual({
      values: { url: "https://api.example", limit: 10, verbose: false },
      secrets: { token: { configured: false, backend: "file" } },
      diagnostics: [],
    });
  });

  test("persists values in settings.json and secrets separately without leaking raw secrets", async () => {
    const saved = await writePluginSettings("@example/demo", fields, {
      values: { url: "https://custom.example", limit: 25, verbose: true },
      secrets: { token: "super-secret-value" },
    });
    expect(saved.values).toEqual({
      url: "https://custom.example",
      limit: 25,
      verbose: true,
    });
    expect(saved.secrets).toEqual({
      token: { configured: true, backend: "file" },
    });
    expect(JSON.stringify(saved)).not.toContain("super-secret-value");

    // Server-side code can read the secret; settings.json itself never contains it.
    expect(await readPluginSecretValue("@example/demo", fields, "token")).toBe(
      "super-secret-value",
    );
    const settingsText = await readFile(pluginSettingsFile("@example/demo"), "utf8");
    expect(settingsText).not.toContain("super-secret-value");
    expect(JSON.parse(settingsText).version).toBe(1);

    // Clearing a secret removes it; resetting a value restores default.
    const cleared = await writePluginSettings("@example/demo", fields, {
      values: { limit: null },
      secrets: { token: null },
    });
    expect(cleared.values.limit).toBe(10);
    expect(cleared.secrets.token.configured).toBe(false);
    expect(await readPluginSecretValue("@example/demo", fields, "token")).toBeUndefined();

    // Removing managed plugin data removes both settings and secrets files.
    await removePluginStorage("@example/demo");
    await expect(readFile(pluginSecretsFile("@example/demo"), "utf8")).rejects.toThrow();
  });

  test("rejects unknown fields, secret writes via values, and out-of-range values", async () => {
    await expect(
      writePluginSettings("@example/demo", fields, { values: { unknown: 1 } }),
    ).rejects.toThrow(/Неизвестная настройка/);

    await expect(
      writePluginSettings("@example/demo", fields, { values: { token: "leak" } }),
    ).rejects.toThrow(/секретом/);

    await expect(
      writePluginSettings("@example/demo", fields, { values: { limit: 999 } }),
    ).rejects.toThrow(/больше максимума/);
  });

  test("sets aside damaged settings.json and falls back to schema defaults", async () => {
    const file = pluginSettingsFile("@example/demo");
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, "{not-json", "utf8");

    const state = await readPluginSettings("@example/demo", fields);
    expect(state.values).toEqual({
      url: "https://api.example",
      limit: 10,
      verbose: false,
    });
  });
});
