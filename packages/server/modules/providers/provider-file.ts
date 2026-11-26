import { readFile } from "node:fs/promises";
import { providersPath } from "@ai-projector/core/modules/app-paths/index.ts";
import { setAsideBroken, writeFileAtomic, withFileLock } from "../atomic-files/index.ts";
import { normalizeStoredProvider } from "./provider-normalize.ts";
import { seededConfig } from "./provider-seeds.ts";
import type { EnvOpenAIFallback, StoredOpenAIProvider, StoredProvidersConfig } from "./types.ts";

/** Записи providers.json идут по очереди: два сохранения не должны потерять друг друга. */
export function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  return withFileLock(providersPath(), fn);
}

export async function loadStoredProviders(
  fallback: EnvOpenAIFallback = {},
): Promise<StoredProvidersConfig> {
  const file = providersPath();
  try {
    let parsed: { activeProviderId?: unknown; providers?: unknown };
    try {
      const value: unknown = JSON.parse(await readFile(file, "utf8"));
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new SyntaxError("providers.json не объект");
      parsed = value;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      const backup = await setAsideBroken(file);
      console.error(
        backup
          ? `providers.json повреждён и сохранён как ${backup}:`
          : "providers.json повреждён и уже удалён, сохранять нечего:",
        error.message,
      );
      return seededConfig(fallback);
    }
    const providers = Array.isArray(parsed.providers)
      ? parsed.providers
          .map((item, index) => normalizeStoredProvider(item, index))
          .filter((item): item is StoredOpenAIProvider => item !== null)
      : [];
    if (providers.length === 0) return seededConfig(fallback);
    const activeProviderId =
      typeof parsed.activeProviderId === "string" &&
      providers.some((item) => item.id === parsed.activeProviderId)
        ? parsed.activeProviderId
        : (providers[0]?.id ?? null);
    return { activeProviderId, providers };
  } catch (error) {
    // A missing file is the first run; any other failure must not look like one.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return seededConfig(fallback);
    throw error;
  }
}

export async function writeProvidersFile(config: StoredProvidersConfig): Promise<void> {
  await writeFileAtomic(providersPath(), `${JSON.stringify(config, null, 2)}\n`);
}
