import {
  assertAllowedKeys,
  assertRecord,
  assertSafeText,
  assertText,
  validateAgentContribution,
  type PluginAgentContribution,
} from "./agent.ts";
import {
  validateBalanceContributions,
  validateUsageContributions,
  type PluginBalanceContribution,
  type PluginUsageContribution,
} from "./balance.ts";
import { validateHttpContributions, type PluginHttpContribution } from "./http.ts";
import {
  assertBrowserEntry,
  validateBrowserContributions,
  type PluginLanguageContribution,
  type PluginPanelContribution,
  type PluginTabContribution,
} from "./browser.ts";
import type { PluginThemeContribution } from "./theme.ts";
import { validateThemeSettings } from "./theme-settings.ts";
import { validatePluginSettings, type PluginSettingField } from "./settings.ts";
import { validateDependencyMap, validatePluginKeywords } from "./metadata.ts";

export type {
  PluginAgentContribution,
  PluginAgentTerminal,
  PluginAgentUsageCommand,
} from "./agent.ts";
export type { PluginBalanceContribution, PluginUsageContribution } from "./balance.ts";
export {
  isPluginHttpPath,
  pluginHttpAccessOf,
  pluginHttpMethods,
  pluginHttpMethodsOf,
  pluginHttpPath,
  validateHttpContributions,
  type PluginHttpAccess,
  type PluginHttpContribution,
  type PluginHttpMethod,
} from "./http.ts";
export type {
  PluginBrowserContributions,
  PluginBrowserEntry,
  PluginLanguageContribution,
  PluginPanelContribution,
  PluginTabContribution,
} from "./browser.ts";
export {
  normalizeThemePatch,
  resolveThemeValues,
  themeEffectProperties,
  themeEffectStyle,
  validateThemeSettings,
  type SavedThemeValues,
  type ThemeSeedOption,
  type ThemeSetting,
  type ThemeValues,
} from "./theme-settings.ts";
export { isPluginIconFile, sanitizePluginIconSvg } from "./icon.ts";
export {
  serializeThemeTokens,
  themeStyleProperties,
  themeTokenNames,
  validateThemeTokens,
} from "./theme.ts";
export type {
  AvailableTheme,
  PluginThemeContribution,
  ThemeTokenName,
  ThemeTokens,
} from "./theme.ts";
export {
  isSafePluginPath,
  pluginAssetPath,
  pluginCommandPrefix,
  pluginPackageKey,
  pluginPackageName,
  pluginReadmePath,
} from "./asset.ts";
export {
  isProjectPluginId,
  parseProjectPluginId,
  pluginBasePath,
  pluginHttpUrl,
  projectPluginId,
  type ProjectPluginRef,
} from "./project.ts";
export * from "./settings.ts";
export {
  parsePluginStorage,
  pluginStorageBytes,
  pluginStorageFits,
  pluginStorageKey,
  pluginStorageMaxBytes,
  pluginStorageMaxKeyLength,
  serializePluginStorage,
  serializePluginStorageValue,
  type PluginStorageDocument,
} from "./storage.ts";

export const pluginApiVersion = 1;

export interface PluginManifest {
  name: string;
  version: string;
  description?: string;
  keywords?: string[];
  engines?: { projector?: string };
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  projector: {
    apiVersion: typeof pluginApiVersion;
    /** A local build command for the settings rebuild action, run in the package folder. */
    build?: string;
    /**
     * Server-side code entry inside the package, relative and never outside it.
     * The file runs in the Projector server process, so enabling it requires explicit user trust.
     */
    server?: string;
    /**
     * Browser ESM entry inside the package. It runs on the Projector/Hub page origin and therefore
     * requires the same explicit trust as server code; it is not a sandbox.
     */
    browser?: string;
    contributes: {
      themes?: PluginThemeContribution[];
      agents?: PluginAgentContribution[];
      balances?: PluginBalanceContribution[];
      usage?: PluginUsageContribution[];
      http?: PluginHttpContribution[];
      languages?: PluginLanguageContribution[];
      panels?: PluginPanelContribution[];
      tabs?: PluginTabContribution[];
      settings?: PluginSettingField[];
    };
  };
}

export interface PluginValidationOptions {
  projectorVersion?: string;
}

const packageNamePattern = /^(?:@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)$/;
const themeIdPattern = /^[a-z0-9][a-z0-9._-]*$/;
const semverPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const maxServerEntryLength = 300;
const serverEntryPattern = /^[A-Za-z0-9._/-]+\.cjs$/;

/**
 * `projector.server` points to a package-relative code entry executed inside the
 * Projector server process; enabling such a package requires explicit user trust.
 */
function assertServerEntry(value: unknown): void {
  if (typeof value !== "string" || !value.trim() || value.length > maxServerEntryLength)
    throw new Error(
      `projector.server: ожидается непустой путь до ${maxServerEntryLength} символов`,
    );
  if (/^[\\/]/.test(value) || /^[A-Za-z]:/.test(value))
    throw new Error("projector.server: путь должен быть относительным");
  if (value.split("/").some((segment) => segment === ".."))
    throw new Error("projector.server: недопустимы сегменты ..");
  if (!value.endsWith(".cjs")) throw new Error("projector.server: ожидается CommonJS-файл .cjs");
  if (!serverEntryPattern.test(value))
    throw new Error("projector.server: недопустимые символы в пути");
}

export function isPluginPackageName(value: unknown): value is string {
  return typeof value === "string" && value.length <= 214 && packageNamePattern.test(value);
}

export function isExternalThemeId(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 300) return false;
  const slash = value.lastIndexOf("/");
  if (slash < 1) return false;
  const packageName = value.slice(0, slash);
  const id = value.slice(slash + 1);
  return isPluginPackageName(packageName) && themeIdPattern.test(id);
}

export function externalThemeId(packageName: string, id: string): string {
  return `${packageName}/${id}`;
}

function compareSemver(left: string, right: string): number {
  const a = left.split(/[-+]/, 1)[0].split(".").map(Number);
  const b = right.split(/[-+]/, 1)[0].split(".").map(Number);
  while (a.length < 3) a.push(0);
  while (b.length < 3) b.push(0);
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] - b[index];
  return 0;
}

function satisfiesProjectorRange(version: string, range: string): boolean {
  if (range === "*" || range === "latest") return true;
  const alternatives = range.trim().split(/\s*\|\|\s*/);
  return alternatives.some((alternative) => {
    const parts = alternative.trim().split(/\s+/);
    return parts.every((part) => {
      const match = /^(>=|<=|>|<|=|\^|~)?\s*v?(\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?)$/.exec(part);
      if (!match) throw new Error("Некорректное требование engines.projector");
      const operator = match[1] ?? "=";
      const target = match[2];
      const comparison = compareSemver(version, target);
      if (operator === "^") {
        const major = Number(target.split(".", 1)[0]);
        return comparison >= 0 && Number(version.split(".", 1)[0]) === major;
      }
      if (operator === "~") {
        const [major, minor] = target.split(".").map(Number);
        const [currentMajor, currentMinor] = version.split(".").map(Number);
        return comparison >= 0 && currentMajor === major && currentMinor === minor;
      }
      return (
        (operator === ">=" && comparison >= 0) ||
        (operator === "<=" && comparison <= 0) ||
        (operator === ">" && comparison > 0) ||
        (operator === "<" && comparison < 0) ||
        (operator === "=" && comparison === 0)
      );
    });
  });
}

function validateDependencies(value: unknown, label: string): void {
  if (value !== undefined) validateDependencyMap(value, label, isPluginPackageName);
}

export function validatePluginManifest(
  value: unknown,
  options: PluginValidationOptions = {},
): PluginManifest {
  assertRecord(value, "Манифест плагина");
  assertAllowedKeys(
    value,
    [
      "name",
      "version",
      "description",
      "license",
      "repository",
      "keywords",
      "private",
      "files",
      "publishConfig",
      "type",
      "engines",
      "dependencies",
      "optionalDependencies",
      "devDependencies",
      "projector",
    ],
    "Манифест плагина",
  );
  if (!isPluginPackageName(value.name)) throw new Error("Некорректное имя пакета плагина");
  assertText(value.version, "Версия плагина", 100);
  if (!semverPattern.test(value.version)) throw new Error("Версия плагина должна быть semver");
  if (value.description !== undefined) assertText(value.description, "Описание плагина", 1000);
  validatePluginKeywords(value.keywords);
  if (value.private !== undefined && typeof value.private !== "boolean")
    throw new Error("private должен быть boolean");
  if (value.type !== undefined && value.type !== "module")
    throw new Error("type плагина должен быть module");
  if (value.engines !== undefined) {
    assertRecord(value.engines, "engines");
    assertAllowedKeys(value.engines, ["projector"], "engines");
    if (value.engines.projector !== undefined)
      assertText(value.engines.projector, "engines.projector", 100);
    if (
      options.projectorVersion &&
      value.engines.projector &&
      !satisfiesProjectorRange(options.projectorVersion, value.engines.projector)
    )
      throw new Error("Плагин несовместим с этой версией Projector");
  }
  validateDependencies(value.dependencies, "dependencies");
  validateDependencies(value.optionalDependencies, "optionalDependencies");
  validateDependencies(value.devDependencies, "devDependencies");
  assertRecord(value.projector, "projector");
  assertAllowedKeys(
    value.projector,
    ["apiVersion", "build", "contributes", "server", "browser"],
    "projector",
  );
  if (value.projector.apiVersion !== pluginApiVersion)
    throw new Error("Неподдерживаемая версия API плагина");
  if (value.projector.build !== undefined)
    assertSafeText(value.projector.build, "projector.build", 1_000);
  assertRecord(value.projector.contributes, "projector.contributes");
  const contributes = value.projector.contributes;
  assertAllowedKeys(
    contributes,
    ["themes", "agents", "balances", "usage", "http", "languages", "panels", "tabs", "settings"],
    "projector.contributes",
  );
  if (contributes.themes !== undefined && !Array.isArray(contributes.themes))
    throw new Error("projector.contributes.themes должен быть массивом");
  if (contributes.agents !== undefined && !Array.isArray(contributes.agents))
    throw new Error("projector.contributes.agents должен быть массивом");
  if (contributes.http !== undefined && !Array.isArray(contributes.http))
    throw new Error("projector.contributes.http должен быть массивом");
  const themes = contributes.themes as unknown[] | undefined;
  const agents = contributes.agents as unknown[] | undefined;
  const balances =
    contributes.balances !== undefined
      ? validateBalanceContributions(contributes.balances)
      : undefined;
  const usage =
    contributes.usage !== undefined ? validateUsageContributions(contributes.usage) : undefined;
  const http = contributes.http as unknown[] | undefined;
  const browserContributions = validateBrowserContributions(contributes);
  if (value.projector.server !== undefined) {
    if (!agents?.length && !balances?.length && !usage?.length && !http?.length)
      throw new Error(
        "projector.server допустим только вместе с contributes.agents, balances, usage или http",
      );
    assertServerEntry(value.projector.server);
  }
  if (balances?.length && value.projector.server === undefined)
    throw new Error("Вклады balances требуют projector.server");
  if (usage?.length && value.projector.server === undefined)
    throw new Error("Вклады usage требуют projector.server");
  if (http?.length && value.projector.server === undefined)
    throw new Error("Вклады http требуют projector.server");
  if (value.projector.browser !== undefined) assertBrowserEntry(value.projector.browser);
  if (
    !value.projector.browser &&
    (browserContributions.languages?.length ||
      browserContributions.panels?.length ||
      browserContributions.tabs?.length)
  )
    throw new Error("Вклады languages, panels и tabs требуют projector.browser");
  if (
    !themes?.length &&
    !agents?.length &&
    !balances?.length &&
    !usage?.length &&
    !http?.length &&
    !browserContributions.languages?.length &&
    !browserContributions.panels?.length &&
    !browserContributions.tabs?.length
  ) {
    if (themes && !agents && !balances && !usage && !http)
      throw new Error("Плагин должен содержать хотя бы одну тему");
    if (agents && !themes && !balances && !usage && !http)
      throw new Error("Плагин должен содержать хотя бы одного агента");
    if (balances && !themes && !agents && !usage && !http)
      throw new Error("Плагин должен содержать хотя бы один вид баланса");
    if (usage && !themes && !agents && !balances && !http)
      throw new Error("Плагин должен содержать хотя бы один вид расхода");
    if (http && !themes && !agents && !balances && !usage)
      throw new Error("Плагин должен содержать хотя бы один маршрут");
    throw new Error("Плагин должен содержать хотя бы одну тему или агента");
  }
  if (themes) {
    const ids = new Set<string>();
    for (const theme of themes) {
      assertRecord(theme, "Тема плагина");
      assertAllowedKeys(
        theme,
        ["id", "title", "description", "mode", "tokens", "settings"],
        "Тема плагина",
      );
      if (typeof theme.id !== "string" || !themeIdPattern.test(theme.id))
        throw new Error("Некорректный идентификатор темы");
      if (ids.has(theme.id)) throw new Error("Повторяющийся идентификатор темы");
      ids.add(theme.id);
      assertText(theme.title, "Название темы");
      if (theme.description !== undefined) assertText(theme.description, "Описание темы", 1000);
      if (theme.mode !== "dark" && theme.mode !== "light")
        throw new Error("Некорректный режим темы");
      validateThemeSettings(theme.settings);
      assertText(theme.tokens, "Путь к токенам темы", 300);
      if (
        theme.tokens.startsWith("/") ||
        theme.tokens.startsWith("\\") ||
        /(^|[\\/])\.\.?([\\/]|$)/.test(theme.tokens) ||
        !/^[a-zA-Z0-9._/-]+\.json$/.test(theme.tokens)
      )
        throw new Error("Небезопасный путь к токенам темы");
    }
  }
  if (agents) {
    const ids = new Set<string>();
    const hasServer = value.projector.server !== undefined;
    for (const agent of agents) validateAgentContribution(agent, ids, { hasServer });
  }
  if (http) validateHttpContributions(http);
  if (contributes.settings !== undefined) validatePluginSettings(contributes.settings);
  return value as unknown as PluginManifest;
}
