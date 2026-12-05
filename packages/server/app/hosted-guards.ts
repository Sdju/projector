// Loads enabled, trusted server plugins inside a hosted runner process (`projector-runner.ts` and
// `plugin-runner.ts`) so that tool guards registered via `api.agents.guards.register(...)` are
// active in hosted answers, not only in the main server process.
import { loadCodeAgents, type PluginServerSettingsApi } from "../modules/agents/plugin/index.ts";
import { beginPluginRoutes, dropPluginRoutes } from "../modules/plugin-routes/index.ts";
import {
  discoverPlugins,
  readPluginSecretValue,
  readPluginSettings,
  type PluginInfo,
} from "../modules/plugins/index.ts";
import { discoverProjectPlugins } from "../modules/project-plugins/index.ts";

export interface HostedGuardsOptions {
  projectId?: string;
  /** Entry path already loaded by `plugin-runner.ts`, skipped to avoid double registration. */
  skipEntry?: string;
}

function createSettingsApi(plugin: PluginInfo): PluginServerSettingsApi {
  const fields = plugin.settings ?? [];
  return {
    async get(id) {
      const state = await readPluginSettings(plugin.id, fields);
      return Object.hasOwn(state.values, id) ? state.values[id] : undefined;
    },
    async getAll() {
      const state = await readPluginSettings(plugin.id, fields);
      return state.values;
    },
    getSecret(id) {
      return readPluginSecretValue(plugin.id, fields, id);
    },
  };
}

async function loadServerPlugins(plugins: PluginInfo[], skipEntry?: string): Promise<void> {
  for (const plugin of plugins) {
    if (
      plugin.status !== "enabled" ||
      !plugin.trusted ||
      !plugin.server ||
      plugin.diagnostics.length > 0
    )
      continue;
    if (skipEntry && plugin.server === skipEntry) continue;
    try {
      beginPluginRoutes(plugin.id);
      await loadCodeAgents(plugin.server, plugin.hash, {
        plugin: plugin.id,
        balances: plugin.balances,
        usage: plugin.usage,
        http: plugin.http,
        settings: createSettingsApi(plugin),
      });
    } catch (error) {
      dropPluginRoutes(plugin.id);
      console.warn(
        `Hosted-раннер не смог загрузить плагин ${plugin.id}:`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}

/**
 * Loads enabled, trusted user-level and (when `projectId` is given) project-level server plugins
 * so their `api.agents.guards` registrations are present in the hosted runner's registry.
 */
export async function loadHostedPluginGuards(options: HostedGuardsOptions = {}): Promise<void> {
  try {
    const userCatalog = await discoverPlugins();
    await loadServerPlugins(userCatalog.plugins, options.skipEntry);
  } catch (error) {
    console.warn(
      "Hosted-раннер не смог прочитать каталог плагинов:",
      error instanceof Error ? error.message : String(error),
    );
  }
  if (!options.projectId) return;
  try {
    const projectCatalog = await discoverProjectPlugins(options.projectId, { applyCode: false });
    await loadServerPlugins(projectCatalog.plugins, options.skipEntry);
  } catch (error) {
    console.warn(
      `Hosted-раннер не смог прочитать проектные плагины ${options.projectId}:`,
      error instanceof Error ? error.message : String(error),
    );
  }
}
