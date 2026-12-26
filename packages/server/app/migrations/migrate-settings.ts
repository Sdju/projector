import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import { writeFileAtomic } from "../../modules/atomic-files/index.ts";

const settings = {
  editor: "editor.json",
  keybindings: "keybindings.json",
  filesExclude: "files-exclude.json",
  actionOrder: "action-order.json",
  hiddenActions: "hidden-actions.json",
  judge: "agent/judge.json",
  agentFeatures: "agent/features.json",
  appearance: "appearance.json",
  launcher: "launcher.json",
};

const trust = {
  presets: "agent/preset-trust.json",
  roles: "agent/role-trust.json",
  devcontainer: "devcontainer-trust.json",
  appearance: "appearance-trust.json",
  widgets: "agent/widget-trust.json",
  workflows: "project-workflow-trust.json",
};

async function read(name: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(join(dataDir(), name), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error(`Не удалось прочитать ${name}`, { cause: error });
  }
}

function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`Некорректный файл ${name}`);
  return value as Record<string, unknown>;
}

// Запускать при остановленном сервере. Сначала проверяем оба документа и все нужные источники.
export async function migrateSettings() {
  const saved = await read("settings.json");
  const decisions = await read("trust.json");
  const doc = object(saved === undefined ? { version: 1 } : saved, "settings.json");
  const registry = object(decisions === undefined ? { version: 1 } : decisions, "trust.json");
  if (doc.version !== 1 || registry.version !== 1)
    throw new Error("Неизвестная версия настроек или доверия");
  const added: string[] = [];
  const imported: string[] = [];
  for (const [key, name] of Object.entries(settings)) {
    if (Object.hasOwn(doc, key)) continue;
    let raw = await read(name);
    if (key === "appearance" && (raw === undefined || !Object.hasOwn(object(raw, name), "fonts"))) {
      const fonts = await read("typography.json");
      if (fonts !== undefined)
        raw = { ...object(raw ?? {}, name), fonts: object(fonts, "typography.json") };
    }
    if (raw === undefined) continue;
    if (key === "keybindings" || key === "hiddenActions") {
      if (!Array.isArray(raw)) throw new Error(`Некорректный файл ${name}`);
      doc[key] = raw;
    } else if (key === "launcher") {
      const { usage: _usage, ...rest } = object(raw, name);
      doc[key] = rest;
    } else {
      const value = object(raw, name);
      doc[key] = key === "filesExclude" ? object(value.exclude ?? value, name) : value;
    }
    added.push(key);
  }
  let launcherUsage: Record<string, unknown> | undefined;
  if ((await read("launcher-usage.json")) === undefined) {
    const raw = await read("launcher.json");
    const usage = raw === undefined ? undefined : object(raw, "launcher.json").usage;
    if (usage != null) launcherUsage = object(usage, "launcher.json");
  }
  for (const [key, name] of Object.entries(trust)) {
    if (Object.hasOwn(registry, key)) continue;
    const raw = await read(name);
    if (raw === undefined) continue;
    const value = object(raw, name);
    if (value.version !== 1) throw new Error(`Неизвестная версия ${name}`);
    registry[key] = object(value.projects, name);
    imported.push(key);
  }
  if (added.length)
    await writeFileAtomic(join(dataDir(), "settings.json"), JSON.stringify(doc, null, 2) + "\n");
  if (launcherUsage !== undefined)
    await writeFileAtomic(
      join(dataDir(), "launcher-usage.json"),
      JSON.stringify(launcherUsage, null, 2) + "\n",
    );
  if (imported.length)
    await writeFileAtomic(join(dataDir(), "trust.json"), JSON.stringify(registry, null, 2) + "\n", {
      ownerOnly: true,
    });
  return {
    settings: added,
    trust: imported,
    ...(launcherUsage !== undefined ? { launcherUsage: true } : {}),
  };
}

if (import.meta.main) console.log(await migrateSettings());
