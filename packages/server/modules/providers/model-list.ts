import { loadStoredProviders } from "./provider-file.ts";
import { resolveOpenAIProvider, envFallbackFromProcess } from "./provider-store.ts";
import type { ProviderKind } from "./types.ts";
import { providerKindDriver } from "./kind-registry.ts";
import { preloadProviderModelCatalog, providerModelCatalog } from "./model-catalog.ts";
import { fetchRemoteModels } from "./models.ts";
import type { ProviderModelCatalog } from "@ai-projector/core/modules/providers/catalog/index.ts";

export interface ProviderModelList {
  models: string[];
  /** What Projector knows about the listed models: window, tariff, abilities and description. */
  details: ProviderModelCatalog;
}

/**
 * Models a provider offers upstream. A draft may bring its own address and key; the stored key is
 * used only for a provider that is already saved, never for an unknown id.
 */
export async function listProviderModels(input: {
  id?: string;
  url?: string;
  kind?: string;
  apiKey?: string;
}): Promise<ProviderModelList> {
  const fallback = envFallbackFromProcess();
  const stored = await loadStoredProviders(fallback);
  const known = stored.providers.find((item) => item.id === input.id);
  const url = input.url?.trim() || known?.url || "";
  const kind: ProviderKind | undefined = input.kind?.trim() || known?.kind;
  const shared = preloadProviderModelCatalog();
  const driver = providerKindDriver(kind);
  let models: string[];
  if (driver?.listModels) {
    const saved = known?.kind === kind ? known : undefined;
    models = await driver.listModels(saved);
  } else {
    const apiKey =
      input.apiKey?.trim() ||
      (known && providerKindDriver(known.kind)?.auth !== "oauth"
        ? (await resolveOpenAIProvider({ providerId: known.id, fallback })).apiKey
        : "");
    models = await fetchRemoteModels(url, apiKey, kind, driver?.headers);
  }
  const details = await providerModelCatalog({ ids: models, kind, shared });
  driver?.decorateModelCatalog?.(models, details);
  return { models, details };
}
