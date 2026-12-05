import { lstat, mkdir, readdir, realpath, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve, sep } from "node:path";
import {
  validatePluginManifest,
  type PluginManifest,
} from "@ai-projector/core/modules/plugins/index.ts";
import { withFileLock } from "../atomic-files/index.ts";
import { buildPluginSource, installPluginBuildDependencies } from "./build.ts";
import { findBlockedPlugin } from "./catalog.ts";
import { ensurePluginDependencies } from "./deps.ts";
import { packagesDirectory } from "./directory.ts";
import { discoverPlugins } from "./discover.ts";
import { copyPackage, destinationFor } from "./install.ts";
import { loadPluginPackage, readJson } from "./load.ts";
import { downloadPluginSource, type PluginInstallOrigin } from "./source.ts";
import { readState, statePath, updateState, type StoredPluginState } from "./state.ts";
import { hashPackage } from "./trust.ts";
import type { PluginCatalog } from "./types.ts";
import { installedProjectorVersion } from "./version.ts";

export type PluginAccessCapability =
  | "browser"
  | "server"
  | "agents"
  | "balances"
  | "usage"
  | "http";

/** Extracts the security-relevant capability set of a plugin manifest. */
export function pluginAccessCapabilities(manifest: PluginManifest): Set<PluginAccessCapability> {
  const caps = new Set<PluginAccessCapability>();
  const contributes = manifest.projector.contributes;
  if (manifest.projector.browser) caps.add("browser");
  if (manifest.projector.server) caps.add("server");
  if (contributes.agents?.length) caps.add("agents");
  if (contributes.balances?.length) caps.add("balances");
  if (contributes.usage?.length) caps.add("usage");
  if (contributes.http?.length) caps.add("http");
  return caps;
}

/** True when `next` requests any capability that was not already granted in `previous`. */
export function accessEscalated(
  previous: ReadonlySet<PluginAccessCapability>,
  next: ReadonlySet<PluginAccessCapability>,
): boolean {
  for (const cap of next) {
    if (!previous.has(cap)) return true;
  }
  return false;
}

function isManagedPath(path: string): boolean {
  return resolve(path).startsWith(`${resolve(packagesDirectory())}${sep}`);
}

/** Removes sibling version directories left behind under `plugins/packages/<name>/`. */
export async function pruneOldManagedVersions(keepDir: string): Promise<void> {
  if (!isManagedPath(keepDir)) return;
  const parent = dirname(resolve(keepDir));
  const keepName = basename(resolve(keepDir));
  try {
    const entries = await readdir(parent, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === keepName || !entry.isDirectory() || entry.isSymbolicLink()) continue;
      await rm(join(parent, entry.name), { recursive: true, force: true }).catch(() => undefined);
    }
  } catch {
    // Ignore missing parent directory during cleanup.
  }
}

function specifierFromOrigin(id: string, origin: PluginInstallOrigin): string {
  if (origin.kind === "npm") return id;
  const ref = origin.ref ? `#${origin.ref}` : "";
  const path = origin.path ? `:${origin.path}` : "";
  return `${origin.url}${ref}${path}`;
}

export interface UpdatePluginOptions {
  /** Override source specifier (npm spec, git URL, or local directory path). */
  source?: string;
  /** Run `projector.build` when updating from source. */
  build?: boolean;
}

/**
 * Transactionally updates a managed plugin:
 * - Preserves trust when the new version does not escalate access capabilities (trust once per access level).
 * - Rolls back files and `plugins.json` if dependencies, validation or activation fail.
 * - Prunes old managed version directories on success.
 */
export function updatePlugin(
  id: string,
  options: UpdatePluginOptions = {},
): Promise<PluginCatalog> {
  return withFileLock(`${statePath()}.lifecycle`, () => runUpdate(id, options));
}

async function runUpdate(id: string, options: UpdatePluginOptions): Promise<PluginCatalog> {
  const catalog = await discoverPlugins();
  const current = catalog.plugins.find((item) => item.id === id);
  if (!current || current.status === "missing" || !current.path)
    throw new Error("Плагин не найден на диске");
  if (!isManagedPath(current.path))
    throw new Error("Плагин установлен вручную; обновите его папку самостоятельно");

  const allState = await readState();
  const prevState = allState[id];
  if (!prevState) throw new Error("Состояние плагина не найдено");

  const oldManifest = validatePluginManifest(await readJson(join(current.path, "package.json")), {
    projectorVersion: installedProjectorVersion(),
  });
  const oldCaps = pluginAccessCapabilities(oldManifest);

  let sourceDir: string;
  let nextOrigin: PluginInstallOrigin | undefined = prevState.origin;
  let cleanupDownload: (() => Promise<void>) | undefined;

  const explicitSource = options.source?.trim();
  const localCandidate =
    explicitSource &&
    (await lstat(resolve(explicitSource))
      .then((stat) => stat.isDirectory())
      .catch(() => false))
      ? resolve(explicitSource)
      : !explicitSource && !prevState.origin && prevState.source
        ? resolve(prevState.source)
        : undefined;

  if (localCandidate) {
    sourceDir = await realpath(localCandidate);
    nextOrigin = undefined;
  } else {
    const spec =
      explicitSource || (prevState.origin ? specifierFromOrigin(id, prevState.origin) : "");
    if (!spec) throw new Error("У плагина нет сохранённого источника для обновления");
    const downloaded = await downloadPluginSource(spec);
    sourceDir = downloaded.path;
    nextOrigin = downloaded.origin;
    cleanupDownload = downloaded.cleanup;
  }

  try {
    const newManifest = validatePluginManifest(await readJson(join(sourceDir, "package.json")), {
      projectorVersion: installedProjectorVersion(),
    });
    if (newManifest.name !== id)
      throw new Error(`Источник содержит плагин ${newManifest.name}, а не ${id}`);
    const blocked = findBlockedPlugin(newManifest.name, newManifest.version);
    if (blocked)
      throw new Error(
        `Версия ${newManifest.version} отозвана${blocked.reason ? `: ${blocked.reason}` : ""}`,
      );

    if (options.build && newManifest.projector.build) {
      await installPluginBuildDependencies(sourceDir);
      await buildPluginSource(sourceDir);
      await rm(join(sourceDir, "node_modules"), { recursive: true, force: true });
    }

    const loaded = await loadPluginPackage(
      { path: sourceDir, source: "direct" },
      installedProjectorVersion(),
    );
    if (loaded.diagnostics.length) throw new Error(loaded.diagnostics[0].message);

    const destination = destinationFor(newManifest, packagesDirectory());
    const sameDestination = resolve(destination) === resolve(current.path);
    const backup = sameDestination ? `${destination}.backup-${randomUUID()}` : undefined;
    const staging = `${destination}.staging-${randomUUID()}`;

    await mkdir(dirname(destination), { recursive: true });
    try {
      await copyPackage(sourceDir, staging);
      if (newManifest.projector.server) await ensurePluginDependencies(staging, newManifest);

      const newCaps = pluginAccessCapabilities(newManifest);
      const requiresTrust = newCaps.size > 0;
      const carryTrust = current.trusted && !accessEscalated(oldCaps, newCaps);

      if (sameDestination && backup) {
        await rename(destination, backup);
      }
      await rename(staging, destination);

      const newHash = requiresTrust ? await hashPackage(destination) : undefined;
      const nextState: StoredPluginState = {
        enabled: requiresTrust ? (carryTrust ? prevState.enabled : false) : prevState.enabled,
        version: newManifest.version,
        ...(requiresTrust && carryTrust && newHash ? { trustedHash: newHash } : {}),
        ...(nextOrigin ? { origin: nextOrigin } : { source: sourceDir }),
      };

      await updateState(id, nextState);
      const nextCatalog = await discoverPlugins();
      const updated = nextCatalog.plugins.find((item) => item.id === id);
      if (nextState.enabled && (!updated || updated.status === "error")) {
        const reason = updated?.diagnostics[0]?.message ?? "Не удалось активировать новую версию";
        throw new Error(reason);
      }

      if (backup) await rm(backup, { recursive: true, force: true }).catch(() => undefined);
      await pruneOldManagedVersions(destination);
      return nextCatalog;
    } catch (error) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined);
      if (sameDestination && backup) {
        await rm(destination, { recursive: true, force: true }).catch(() => undefined);
        await rename(backup, destination).catch(() => undefined);
      } else if (!sameDestination) {
        await rm(destination, { recursive: true, force: true }).catch(() => undefined);
      }
      await updateState(id, prevState).catch(() => undefined);
      await discoverPlugins().catch(() => undefined);
      throw error;
    }
  } finally {
    await cleanupDownload?.();
  }
}
