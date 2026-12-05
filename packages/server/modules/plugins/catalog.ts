import type { PluginSearchResult } from "./search.ts";

export interface BlockedPluginEntry {
  name: string;
  /** Exact version or `"*"` to block all versions of the package. */
  version: string;
  reason?: string;
}

export interface StaticPluginCatalog {
  plugins: PluginSearchResult[];
  blocked: BlockedPluginEntry[];
}

const DEFAULT_CATALOG_URL =
  "https://raw.githubusercontent.com/Sdju/projector/master/plugins/catalog.json";
const CACHE_TTL_MS = 5 * 60_000;

interface CachedStaticCatalog {
  url: string;
  expiresAt: number;
  catalog: StaticPluginCatalog;
}

let cached: CachedStaticCatalog | undefined;
let testBlockedOverride: BlockedPluginEntry[] | undefined;

function catalogUrl(): string {
  return process.env.PROJECTOR_PLUGIN_CATALOG_URL ?? DEFAULT_CATALOG_URL;
}

function asText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function parseCatalog(raw: unknown): StaticPluginCatalog {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("Некорректный статический catalog.json");
  const record = raw as Record<string, unknown>;
  const plugins: PluginSearchResult[] = [];
  if (Array.isArray(record.plugins)) {
    for (const item of record.plugins) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const entry = item as Record<string, unknown>;
      const name = asText(entry.name);
      const version = asText(entry.version);
      const source = asText(entry.source);
      if (!name || !version || !source) continue;
      plugins.push({
        name,
        version,
        ...(asText(entry.description) ? { description: asText(entry.description) } : {}),
        official: entry.official !== false,
        source,
        ...(entry.build === true ? { build: true } : {}),
      });
    }
  }
  const blocked: BlockedPluginEntry[] = [];
  if (Array.isArray(record.blocked)) {
    for (const item of record.blocked) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const entry = item as Record<string, unknown>;
      const name = asText(entry.name);
      const version = asText(entry.version);
      if (!name || !version) continue;
      blocked.push({
        name,
        version,
        ...(asText(entry.reason) ? { reason: asText(entry.reason) } : {}),
      });
    }
  }
  return { plugins, blocked };
}

/** Loads the static curated `catalog.json` with a 5-minute TTL cache; returns `undefined` if unreachable. */
export async function loadStaticCatalog(): Promise<StaticPluginCatalog | undefined> {
  const url = catalogUrl();
  if (!url) return undefined;
  if (cached && cached.url === url && cached.expiresAt > Date.now()) return cached.catalog;
  try {
    const parsedUrl = new URL(url);
    if (
      parsedUrl.protocol !== "https:" &&
      parsedUrl.hostname !== "127.0.0.1" &&
      parsedUrl.hostname !== "localhost"
    )
      return undefined;
    const response = await fetch(parsedUrl, {
      headers: { accept: "application/json", "user-agent": "projector-plugin-catalog" },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return undefined;
    const catalog = parseCatalog(await response.json());
    cached = { url, expiresAt: Date.now() + CACHE_TTL_MS, catalog };
    return catalog;
  } catch {
    return undefined;
  }
}

/** Synchronous kill-list check against the cached static catalog (or test override). */
export function findBlockedPlugin(name: string, version?: string): BlockedPluginEntry | undefined {
  const list = testBlockedOverride ?? cached?.catalog.blocked ?? [];
  return list.find(
    (entry) => entry.name === name && (entry.version === "*" || entry.version === version),
  );
}

/** Clears cached static catalog and any test blocklist override. */
export function clearStaticCatalogCache(): void {
  cached = undefined;
  testBlockedOverride = undefined;
}

/** Sets an in-memory blocklist override (primarily for tests). */
export function setBlockedPluginsForTest(entries: BlockedPluginEntry[] | undefined): void {
  testBlockedOverride = entries;
}
