import { findBlockedPlugin, loadStaticCatalog } from "./catalog.ts";
import { searchGitHubPlugins } from "./github-catalog.ts";

export interface PluginSearchResult {
  name: string;
  version: string;
  description?: string;
  official: boolean;
  source: string;
  build?: boolean;
}

const officialScope = "@ai-projector/";
const pluginKeyword = "projector-plugin";

function registryUrl(): URL {
  const value =
    process.env.NPM_CONFIG_REGISTRY ??
    process.env.npm_config_registry ??
    "https://registry.npmjs.org";
  const url = new URL(value.endsWith("/") ? value : `${value}/`);
  if (url.protocol !== "https:" && url.hostname !== "127.0.0.1" && url.hostname !== "localhost")
    throw new Error("npm registry должен использовать HTTPS");
  return url;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

async function searchRegistry(query: string): Promise<unknown> {
  const url = new URL("-/v1/search", registryUrl());
  url.searchParams.set("text", query);
  url.searchParams.set("size", "50");
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`npm registry ответил ${response.status}`);
  return response.json();
}

function results(value: unknown, queryOfficial: boolean): PluginSearchResult[] {
  if (!value || typeof value !== "object" || !("objects" in value) || !Array.isArray(value.objects))
    throw new Error("npm registry вернул некорректный ответ поиска");
  const found: PluginSearchResult[] = [];
  for (const item of value.objects) {
    if (!item || typeof item !== "object" || !("package" in item)) continue;
    const pkg = item.package;
    if (!pkg || typeof pkg !== "object") continue;
    const record = pkg as Record<string, unknown>;
    const name = text(record.name);
    const version = text(record.version);
    if (!name || !version) continue;
    const official = name.startsWith(officialScope);
    const keywords = Array.isArray(record.keywords) ? record.keywords : [];
    if (!keywords.includes(pluginKeyword) || (!official && queryOfficial)) continue;
    found.push({
      name,
      version,
      description: text(record.description),
      official,
      source: `${name}@${version}`,
    });
  }
  return found;
}

/** npm's public search API: community packages opt in by keyword, the Projector scope is official. */
export async function searchPlugins(query: unknown): Promise<PluginSearchResult[]> {
  const suffix = typeof query === "string" ? query.trim().slice(0, 100) : "";
  const staticCatalog = await loadStaticCatalog();
  const staticFilter = suffix.toLowerCase();
  const staticItems = staticCatalog
    ? staticCatalog.plugins.filter(
        (item) =>
          !staticFilter ||
          `${item.name} ${item.description ?? ""}`.toLowerCase().includes(staticFilter),
      )
    : undefined;
  const [community, official, github] = await Promise.allSettled([
    searchRegistry(`keywords:${pluginKeyword}${suffix ? ` ${suffix}` : ""}`),
    searchRegistry(`scope:ai-projector keywords:${pluginKeyword}${suffix ? ` ${suffix}` : ""}`),
    staticItems ? Promise.resolve(staticItems) : searchGitHubPlugins(suffix),
  ]);
  const githubItems = (github.status === "fulfilled" ? github.value : []).filter(
    (item) => !findBlockedPlugin(item.name, item.version),
  );
  if (community.status === "rejected") {
    if (githubItems.length) return githubItems;
    throw community.reason;
  }
  if (official.status === "rejected") {
    if (githubItems.length) return githubItems;
    throw official.reason;
  }
  const packages = new Map<string, PluginSearchResult>();
  for (const item of [
    ...githubItems,
    ...results(official.value, true),
    ...results(community.value, false),
  ]) {
    if (findBlockedPlugin(item.name, item.version)) continue;
    if (!packages.has(item.name)) packages.set(item.name, item);
  }
  return [...packages.values()].sort((left, right) =>
    left.official === right.official ? left.name.localeCompare(right.name) : left.official ? -1 : 1,
  );
}
