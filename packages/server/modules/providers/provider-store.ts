import { HttpError } from "../http/index.ts";
import { vault as systemVault } from "../secrets/index.ts";
import { inferProviderKind, isProviderKind } from "./kinds.ts";
import { providerKindDriver } from "./kind-registry.ts";
import { resolveModel, sanitizeModels } from "./models.ts";
import { strictProviderCandidate } from "./strict-candidate.ts";
import { defaultThinkingStyle, isThinkingStyle } from "./thinking.ts";
import { loadStoredProviders, withWriteLock, writeProvidersFile } from "./provider-file.ts";
import { providerReaderKinds } from "./reader-kinds.ts";
import { DEFAULT_MODEL, ENV_PROVIDER_ID, envProvider } from "./provider-seeds.ts";
import { DEFAULT_PROVIDERS_SECRET, revealSecret } from "./secret-obfuscation.ts";
import {
  fallbackModelOf,
  fallbackOf,
  publicProviders,
  sanitizeName,
  sanitizeProviderId,
  sanitizeUrl,
} from "./provider-normalize.ts";
import type {
  EnvOpenAIFallback,
  OpenAIProviderWrite,
  OpenAIProvidersPublicState,
  OpenAIProvidersWriteState,
  ResolvedOpenAIProvider,
  StoredOpenAIProvider,
} from "./types.ts";

let providerVault = systemVault;
/** Test hook: replaces the secret vault. */
export const useProviderVault = (next: typeof systemVault) => {
  providerVault = next;
};
const keyAccount = (id: string, balance = false) => `provider:${id}${balance ? ":balance" : ""}`;

export async function loadPublicProviders(
  fallback: EnvOpenAIFallback = {},
): Promise<OpenAIProvidersPublicState> {
  // Keys left in the file by older versions move into the keyring on first view.
  await migrateProviderKeys(fallback).catch((error) =>
    console.error("Перенос ключей провайдеров в системное хранилище:", error.message),
  );
  const stored = await loadStoredProviders(fallback);
  return {
    activeProviderId: stored.activeProviderId,
    providers: await publicProviders(stored.providers, fallback.apiKey),
    ...providerReaderKinds(),
  };
}

/**
 * Keys live only in the OS keyring; the providers file holds settings and never a new key. Without
 * a reachable keyring a key cannot be saved, so the caller refuses before the user types one.
 */
export async function assertKeyStore(): Promise<void> {
  if ((await providerVault.storage()).backend !== "keyring")
    throw new HttpError(
      409,
      "Ключи провайдеров хранятся в системном хранилище секретов, оно недоступно",
    );
}

async function storeKey(id: string, plain: string, balance = false): Promise<void> {
  await assertKeyStore();
  await providerVault.set(keyAccount(id, balance), `Projector: провайдер ${id}`, plain);
}

async function mergeProviderWrite(
  item: OpenAIProviderWrite,
  index: number,
  existingById: Map<string, StoredOpenAIProvider>,
): Promise<StoredOpenAIProvider> {
  const id =
    typeof item.id === "string" && item.id.trim()
      ? sanitizeProviderId(item.id)
      : `provider-${index + 1}`;
  const previous = existingById.get(id);
  const url = sanitizeUrl(item.url);
  const kind = isProviderKind(item.kind) ? item.kind : (previous?.kind ?? inferProviderKind(url));
  const driver = providerKindDriver(kind);
  const oauth = driver?.auth === "oauth";
  const base = {
    id,
    name: sanitizeName(item.name, `Провайдер ${index + 1}`),
    kind,
    thinkingStyle: isThinkingStyle(item.thinkingStyle)
      ? item.thinkingStyle
      : (previous?.thinkingStyle ?? defaultThinkingStyle(kind)),
    ...fallbackOf(item.fallbackModel ?? previous?.fallbackModel),
    url: driver?.fixedUrl ?? url,
    enabled: item.enabled === undefined ? (previous?.enabled ?? true) : item.enabled !== false,
    models:
      item.models === undefined && !item.model
        ? (previous?.models ?? [])
        : sanitizeModels(item.models, item.model),
  };
  const stored: StoredOpenAIProvider = {
    ...base,
    // An OAuth provider owns its own token; an API key left from another kind would look like a
    // successful connection while requests still require OAuth.
    apiKey: oauth ? "" : (previous?.apiKey ?? ""),
    ...(!oauth && previous?.vault ? { vault: previous.vault } : {}),
    ...(!oauth && previous?.balanceApiKey ? { balanceApiKey: previous.balanceApiKey } : {}),
    ...(!oauth && previous?.balanceVault ? { balanceVault: previous.balanceVault } : {}),
  };
  if (typeof item.apiKey === "string" && !oauth) {
    const plain = item.apiKey.trim();
    if (plain) {
      await storeKey(id, plain);
      stored.apiKey = "";
      stored.vault = "keyring";
    } else {
      stored.apiKey = "";
      delete stored.vault;
    }
  }
  if (typeof item.balanceApiKey === "string" && !oauth) {
    const plain = item.balanceApiKey.trim();
    if (plain) {
      await storeKey(id, plain, true);
      stored.balanceApiKey = "";
      stored.balanceVault = "keyring";
    } else {
      stored.balanceApiKey = "";
      delete stored.balanceVault;
    }
  }
  return stored;
}

/** Removes keyring entries of providers that were deleted or whose key was cleared. */
async function dropRetiredKeys(
  before: StoredOpenAIProvider[],
  after: StoredOpenAIProvider[],
): Promise<void> {
  for (const old of before) {
    if (
      old.vault === "keyring" &&
      !after.some((item) => item.id === old.id && item.vault === "keyring")
    )
      await providerVault.delete(keyAccount(old.id));
    if (
      old.balanceVault === "keyring" &&
      !after.some((item) => item.id === old.id && item.balanceVault === "keyring")
    )
      await providerVault.delete(keyAccount(old.id, true));
  }
}

/** Driver-owned credentials of a provider that was deleted or changed to another kind. */
async function dropRetiredDrivers(
  before: StoredOpenAIProvider[],
  after: StoredOpenAIProvider[],
): Promise<void> {
  for (const old of before) {
    const driver = providerKindDriver(old.kind);
    if (!driver?.onRetire) continue;
    if (after.some((item) => item.id === old.id && item.kind === old.kind)) continue;
    await driver
      .onRetire(old.id)
      .catch((error) =>
        console.error(
          `${old.kind} ${old.id}: не удалось удалить учётные данные:`,
          (error as Error).message,
        ),
      );
  }
}

export async function saveProviders(
  payload: OpenAIProvidersWriteState,
  fallback: EnvOpenAIFallback = {},
): Promise<OpenAIProvidersPublicState> {
  return withWriteLock(async () => {
    const existing = await loadStoredProviders(fallback);
    const existingById = new Map(existing.providers.map((item) => [item.id, item]));
    const providers = await Promise.all(
      payload.providers.map((item, index) => mergeProviderWrite(item, index, existingById)),
    );
    // Keyring entries go before the file, so a failed keyring write keeps the previous state.
    await dropRetiredKeys(existing.providers, providers);
    if (providers.length === 0) {
      const next = { activeProviderId: null, providers: [] };
      await writeProvidersFile(next);
      await dropRetiredDrivers(existing.providers, providers);
      return {
        activeProviderId: null,
        providers: [],
        ...providerReaderKinds(),
      };
    }
    const requestedActive =
      typeof payload.activeProviderId === "string"
        ? payload.activeProviderId
        : existing.activeProviderId;
    const activeProviderId = providers.some((item) => item.id === requestedActive)
      ? requestedActive
      : providers[0].id;
    const next = { activeProviderId, providers };
    await writeProvidersFile(next);
    await dropRetiredDrivers(existing.providers, providers);
    return {
      activeProviderId,
      providers: await publicProviders(providers, fallback.apiKey),
      ...providerReaderKinds(),
    };
  });
}

/**
 * Atomically upserts one provider row while letting an external credential store commit alongside
 * the file write under the providers write lock.
 */
export function upsertProviderWithCommit({
  id,
  kind,
  name,
  url,
  fallback,
  requireExisting,
  models,
  commit,
}: {
  id: string;
  kind: StoredOpenAIProvider["kind"];
  name: string;
  url: string;
  fallback: EnvOpenAIFallback;
  requireExisting: boolean;
  models: (previous: StoredOpenAIProvider["models"]) => StoredOpenAIProvider["models"];
  commit: (write: () => Promise<void>) => Promise<void>;
}): Promise<void> {
  return withWriteLock(async () => {
    const stored = await loadStoredProviders(fallback);
    const current = stored.providers.find((item) => item.id === id);
    if ((current && current.kind !== kind) || (!current && requireExisting))
      throw new HttpError(409, "Провайдер изменился во время входа");
    const row = await mergeProviderWrite(
      {
        id,
        name: current?.name ?? name,
        kind,
        url,
        models: models(current?.models ?? []),
      },
      0,
      new Map(current ? [[id, current]] : []),
    );
    const providers = stored.providers.map((item) => (item.id === id ? row : item));
    if (!current) providers.push(row);
    const next = { activeProviderId: stored.activeProviderId ?? id, providers };
    await commit(() => writeProvidersFile(next));
  });
}

export async function setActiveProvider(
  providerId: string,
  fallback: EnvOpenAIFallback = {},
): Promise<OpenAIProvidersPublicState> {
  return withWriteLock(async () => {
    const stored = await loadStoredProviders(fallback);
    const id = sanitizeProviderId(providerId);
    if (!stored.providers.some((item) => item.id === id)) {
      throw new HttpError(404, "Провайдер не найден");
    }
    const next = { ...stored, activeProviderId: id };
    await writeProvidersFile(next);
    return {
      activeProviderId: id,
      providers: await publicProviders(stored.providers, fallback.apiKey),
      ...providerReaderKinds(),
    };
  });
}

function revealFileKey(storedKey: string, secret: string): string {
  if (!storedKey.trim()) return "";
  try {
    return revealSecret(storedKey, secret);
  } catch {
    return "";
  }
}

async function revealProviderKey(
  provider: StoredOpenAIProvider,
  secret: string,
  envKey: string,
  balance = false,
): Promise<string> {
  const storedKey = balance ? (provider.balanceApiKey ?? "") : provider.apiKey;
  const storedVault = balance ? provider.balanceVault : provider.vault;
  if (!balance && provider.id === ENV_PROVIDER_ID && !storedKey.trim()) return envKey.trim();
  if (storedVault !== "keyring") return revealFileKey(storedKey, secret);
  try {
    return (await providerVault.get(keyAccount(provider.id, balance))) ?? "";
  } catch (error) {
    console.error(`Провайдер ${provider.id}: ключ недоступен: ${(error as Error).message}`);
    return "";
  }
}

async function toResolved(
  provider: StoredOpenAIProvider,
  secret: string,
  envKey: string,
  modelName?: string,
): Promise<ResolvedOpenAIProvider> {
  const oauth = providerKindDriver(provider.kind)?.auth === "oauth";
  return {
    id: provider.id,
    name: provider.name,
    kind: provider.kind,
    thinkingStyle: provider.thinkingStyle,
    url: provider.url.trim(),
    ...resolveModel(provider.models, modelName, DEFAULT_MODEL),
    fallback: fallbackModelOf(provider),
    apiKey: oauth ? "" : await revealProviderKey(provider, secret, envKey),
    balanceApiKey: oauth ? "" : await revealProviderKey(provider, secret, envKey, true),
  };
}

/**
 * Moves keys still kept in the providers file into the keyring once it is reachable. The file is
 * rewritten only after each keyring value reads back identically.
 */
export function migrateProviderKeys(fallback: EnvOpenAIFallback = {}): Promise<void> {
  return withWriteLock(async () => {
    if ((await providerVault.storage()).backend !== "keyring") return;
    const stored = await loadStoredProviders(fallback);
    const secret = fallback.secret || DEFAULT_PROVIDERS_SECRET;
    let moved = false;
    const providers: StoredOpenAIProvider[] = [];
    for (const item of stored.providers) {
      const next = { ...item };
      for (const balance of [false, true]) {
        const storedKey = balance ? (item.balanceApiKey ?? "") : item.apiKey;
        const storedVault = balance ? item.balanceVault : item.vault;
        const plain = storedVault || !storedKey.trim() ? "" : revealFileKey(storedKey, secret);
        if (!plain) continue;
        const account = keyAccount(item.id, balance);
        await providerVault.set(account, `Projector: провайдер ${item.id}`, plain);
        if ((await providerVault.get(account)) !== plain)
          throw new Error(`Не удалось проверить ключ провайдера ${item.id}`);
        if (balance) {
          next.balanceApiKey = "";
          next.balanceVault = "keyring";
        } else {
          next.apiKey = "";
          next.vault = "keyring";
        }
        moved = true;
      }
      providers.push(next);
    }
    if (moved) await writeProvidersFile({ activeProviderId: stored.activeProviderId, providers });
  });
}

export async function resolveOpenAIProvider(
  options: {
    providerId?: string;
    /** Registered name of the model; without a match the provider's first model unless strict. */
    model?: string;
    /** Route candidates must never silently fall through to the active provider. */
    strict?: boolean;
    fallback?: EnvOpenAIFallback;
  } = {},
): Promise<ResolvedOpenAIProvider> {
  const fallback = options.fallback ?? envFallbackFromProcess();
  const secret = fallback.secret || DEFAULT_PROVIDERS_SECRET;
  const stored = await loadStoredProviders(fallback);
  const requested = options.providerId?.trim() ?? "";
  const exact = options.strict
    ? strictProviderCandidate(stored.providers, requested, options.model)
    : stored.providers.find((item) => item.id === requested);
  const selected =
    exact ||
    stored.providers.find((item) => item.id === stored.activeProviderId) ||
    stored.providers[0];

  const envKey = fallback.apiKey ?? "";
  if (selected?.url.trim()) return toResolved(selected, secret, envKey, options.model);

  const fromEnv = envProvider(fallback);
  if (fromEnv?.url.trim()) return toResolved(fromEnv, secret, envKey, options.model);

  throw new HttpError(400, "Провайдер Qwen/OpenAI не настроен");
}

export function envFallbackFromProcess(): EnvOpenAIFallback {
  return {
    url: process.env.OPENAI_URL || process.env.QWEN_URL,
    apiKey:
      process.env.OPENAI_API_KEY || process.env.DASHSCOPE_API_KEY || process.env.QWENCLOUD_API_KEY,
    model: process.env.OPENAI_MODEL || process.env.QWEN_MODEL,
    secret: process.env.PROVIDERS_SECRET,
  };
}
