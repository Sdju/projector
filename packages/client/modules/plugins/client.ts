import {
  pluginPackageKey,
  pluginReadmePath,
  type AvailableTheme,
  type PluginAgentContribution,
  type PluginBalanceContribution,
  type PluginBrowserEntry,
  type PluginHttpContribution,
  type PluginLanguageContribution,
  type PluginPanelContribution,
  type PluginSettingField,
  type PluginSettingsState,
  type PluginTabContribution,
  type PluginManifest,
} from "@ai-projector/core/modules/plugins/index.ts";

export type PluginStatus = "enabled" | "disabled" | "error" | "missing";

export interface PluginInfo {
  id: string;
  /** Manifest name; project entries carry a scoped `id`. */
  packageName?: string;
  scope?: "user" | "project";
  projectId?: string;
  version?: string;
  description?: string;
  status: PluginStatus;
  enabled: boolean;
  trusted: boolean;
  requiresTrust?: boolean;
  code?: boolean;
  readme?: boolean;
  hash?: string;
  server?: string;
  browser?: PluginBrowserEntry & { hash: string };
  path?: string;
  source?: string;
  origin?:
    | { kind: "npm"; spec: string; integrity?: string }
    | { kind: "git"; url: string; ref?: string; path?: string; commit: string };
  diagnostics: { message: string }[];
  themes: AvailableTheme[];
  agents: PluginAgentContribution[];
  balances: PluginBalanceContribution[];
  http: PluginHttpContribution[];
  languages: PluginLanguageContribution[];
  panels: PluginPanelContribution[];
  tabs: PluginTabContribution[];
  settings: PluginSettingField[];
  dependencies?: Record<string, string>;
}

export interface PluginSearchResult {
  name: string;
  version: string;
  description?: string;
  official: boolean;
  source: string;
  build?: boolean;
}

export interface PluginCatalog {
  directory: string;
  plugins: PluginInfo[];
  availableThemes: AvailableTheme[];
}

import { deviceUrl } from "../../common/utilities/device-url.ts";

async function request<T>(init?: RequestInit): Promise<T> {
  const response = await fetch(deviceUrl("/api/plugins"), {
    ...init,
    headers: { "Content-Type": "application/json" },
  });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Не удалось выполнить действие с плагином");
  return data;
}

/** Older servers and test fixtures omit newer fields; the screen and runtime still need arrays. */
function normalizeCatalog(catalog: PluginCatalog): PluginCatalog {
  return {
    ...catalog,
    plugins: catalog.plugins.map((plugin) => ({
      ...plugin,
      trusted: plugin.trusted === true,
      requiresTrust:
        plugin.requiresTrust ??
        (plugin.code === true ||
          (plugin.agents?.length ?? 0) > 0 ||
          (plugin.balances?.length ?? 0) > 0),
      code: plugin.code === true,
      readme: plugin.readme === true,
      agents: Array.isArray(plugin.agents) ? plugin.agents : [],
      balances: Array.isArray(plugin.balances) ? plugin.balances : [],
      http: Array.isArray(plugin.http) ? plugin.http : [],
      languages: Array.isArray(plugin.languages) ? plugin.languages : [],
      panels: Array.isArray(plugin.panels) ? plugin.panels : [],
      tabs: Array.isArray(plugin.tabs) ? plugin.tabs : [],
      settings: Array.isArray(plugin.settings) ? plugin.settings : [],
    })),
  };
}

export function fetchPlugins(): Promise<PluginCatalog> {
  return request<PluginCatalog>().then(normalizeCatalog);
}

export async function searchPlugins(query = ""): Promise<PluginSearchResult[]> {
  const response = await fetch(deviceUrl(`/api/plugins/search?q=${encodeURIComponent(query)}`));
  const data = (await response.json()) as { plugins?: PluginSearchResult[]; error?: string };
  if (!response.ok) throw new Error(data.error || "Не удалось найти плагины в npm");
  return Array.isArray(data.plugins) ? data.plugins : [];
}

export interface PluginSourcePreview {
  manifest: PluginManifest;
  readme: string | null;
  origin: NonNullable<PluginInfo["origin"]>;
  themes: AvailableTheme[];
}

export async function fetchPluginPreview(source: string): Promise<PluginSourcePreview> {
  const response = await fetch(
    deviceUrl(`/api/plugins/preview?source=${encodeURIComponent(source)}`),
  );
  const data = (await response.json()) as PluginSourcePreview & { error?: string };
  if (!response.ok) throw new Error(data.error || "Не удалось загрузить описание плагина");
  return data;
}

export function pluginAction(
  action:
    | "refresh"
    | "enable"
    | "disable"
    | "install"
    | "install-source"
    | "rebuild"
    | "trust"
    | "remove",
  body: { id?: string; path?: string; source?: string; build?: boolean } = {},
): Promise<PluginCatalog> {
  return request<PluginCatalog>({ method: "POST", body: JSON.stringify({ action, ...body }) }).then(
    normalizeCatalog,
  );
}

export async function fetchPluginReadme(id: string): Promise<string | null> {
  const response = await fetch(deviceUrl(pluginReadmePath(id)));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Не удалось прочитать README плагина");
  return response.text();
}

export async function fetchPluginSettings(id: string): Promise<PluginSettingsState> {
  const response = await fetch(deviceUrl(`/api/plugins/${pluginPackageKey(id)}/settings`), {
    cache: "no-store",
  });
  const data = (await response.json()) as PluginSettingsState & { error?: string };
  if (!response.ok) throw new Error(data.error || "Не удалось загрузить настройки плагина");
  return {
    values: data.values ?? {},
    secrets: data.secrets ?? {},
    diagnostics: Array.isArray(data.diagnostics) ? data.diagnostics : [],
  };
}

export async function savePluginSettings(
  id: string,
  patch: { values?: Record<string, unknown>; secrets?: Record<string, string | null> },
): Promise<PluginSettingsState> {
  const response = await fetch(deviceUrl(`/api/plugins/${pluginPackageKey(id)}/settings`), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const data = (await response.json()) as PluginSettingsState & { error?: string };
  if (!response.ok) throw new Error(data.error || "Не удалось сохранить настройки плагина");
  return {
    values: data.values ?? {},
    secrets: data.secrets ?? {},
    diagnostics: Array.isArray(data.diagnostics) ? data.diagnostics : [],
  };
}

export async function saveAppearance(choice: string): Promise<void> {
  const response = await fetch(deviceUrl("/api/appearance"), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ choice }),
  });
  const data = (await response.json()) as { error?: string };
  if (!response.ok) throw new Error(data.error || "Не удалось применить тему");
}
