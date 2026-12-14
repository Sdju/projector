import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { AgentBackend } from "../../agent/index.ts";
import {
  agentEnv,
  assertHostProject,
  attachedImages,
  createReplay,
  promptWithHistory,
  registerInjector,
  runHostedAgent,
  SESSION_LIST_LIMIT,
} from "../../agent/index.ts";
import { featureEnabled, featurePrompt } from "../../agent-features/index.ts";
import { roleContext } from "../../agent-roles/index.ts";
import { mcpConfigsForNames, mcpServerConfigs } from "../../agent-mcp/index.ts";
import { trustedProjectWidgets } from "../../project-widgets/index.ts";
import { projectRoot as resolveProjectRoot } from "../../trusted-project-file/index.ts";
import { addPluginRoute, type PluginRouteRegistration } from "../../plugin-routes/index.ts";
import { registerAgentGuard } from "../../agent-guards/index.ts";
import { assertUsageNetworkContext } from "../../network/index.ts";
import { parseProjectPluginId, projectPluginId } from "@ai-projector/core/modules/plugins/index.ts";
import { renderWidgetGuide } from "@ai-projector/core/modules/widget-catalog/index.ts";
import { clearSessionEnv } from "@ai-projector/core/modules/os/index.ts";
import { ideMcpServer } from "../ide-mcp/index.ts";
import { sharedSkillsTextFor } from "../../agent-skills/index.ts";
import { createServerScope, disposePluginScope, replacePluginScope } from "./scope.ts";
import { registerBalanceResolver, registerProviderUsage } from "../../providers/index.ts";
import {
  createAcpBackend,
  createPlainDialect,
  extendPlainDialect,
  inputOf,
  isOver,
  readCompaction,
  shorten,
  uuidV7Time,
} from "../acp/index.ts";
import type {
  PluginBalanceProvider,
  PluginCodeApi,
  PluginCodeLoadOptions,
  PluginUsageProvider,
} from "./types.ts";

export type {
  PluginAgentGuardsApi,
  PluginAgentsApi,
  PluginBalanceDeclaration,
  PluginBalanceProvider,
  PluginCodeApi,
  PluginCodeLoadOptions,
  PluginFeatureApi,
  PluginHostApi,
  PluginHttpApi,
  PluginMcpApi,
  PluginNetworkApi,
  PluginProviderApi,
  PluginRoleApi,
  PluginServerSettingsApi,
  PluginUsageProvider,
  PluginWidgetApi,
} from "./types.ts";

const requirePlugin = createRequire(import.meta.url);
const loaded = new Map<string, Promise<Record<string, unknown>>>();

/** The generic process that loads a plugin and runs one of its answers without hosting again. */
const RUNNER = fileURLToPath(new URL("../../../app/plugin-runner.ts", import.meta.url));

/** Disposes the plugin's server scope, removing balance readers and `onDispose` hooks. */
export function clearPluginBalances(plugin: string): void {
  disposePluginScope(plugin);
}

/**
 * Loads a package's `server.js`, asks it for the agents and balance readers it contributes, and
 * reconciles both registries. The module import is cached by content hash; the factory runs on
 * every reconcile so disabling and re-enabling a package re-registers its readers. This executes
 * plugin code in the server process and is only reached after trust and enable.
 */
export async function loadCodeAgents(
  entry: string,
  hash?: string,
  options: PluginCodeLoadOptions = {},
): Promise<AgentBackend[]> {
  const scope = options.plugin ? replacePluginScope(options.plugin) : createServerScope(entry);
  const key = `${entry}\n${hash ?? ""}`;
  let pending = loaded.get(key);
  if (!pending) {
    // The package builds to CommonJS on purpose: a computed dynamic `import()` is forbidden by
    // the architecture rule, while `createRequire` still loads an arbitrary trusted entry path.
    delete requirePlugin.cache[entry];
    pending = Promise.resolve(requirePlugin(entry) as Record<string, unknown>);
    loaded.set(key, pending);
    pending.catch(() => loaded.delete(key));
  }
  const module = await pending;
  const usesCreatePlugin = typeof module.createPlugin === "function";
  const factory = module.createPlugin ?? module.createAgents ?? module.default;
  if (typeof factory !== "function")
    throw new Error("Плагин не экспортирует createPlugin(api) или createAgents(api)");
  const declared = new Map((options.balances ?? []).map((item) => [item.kind, item]));
  const declaredUsage = new Map((options.usage ?? []).map((item) => [item.kind, item]));
  const declaredRoutes = new Map((options.http ?? []).map((route) => [route.id, route]));
  const registeredRoutes = new Set<string>();
  const registerRoute = (registration: PluginRouteRegistration): void => {
    if (
      !registration ||
      typeof registration.id !== "string" ||
      typeof registration.handle !== "function"
    )
      throw new Error("Плагин вернул некорректный маршрут");
    if (registeredRoutes.has(registration.id))
      throw new Error(`Маршрут ${registration.id} уже зарегистрирован`);
    registeredRoutes.add(registration.id);
    // The isolated runner loads the same package for one agent answer; it serves no HTTP.
    if (!options.plugin) return;
    const declaration = declaredRoutes.get(registration.id);
    if (!declaration) throw new Error(`Маршрут ${registration.id} не объявлен в contributes.http`);
    addPluginRoute(options.plugin, declaration, registration.handle);
  };
  const registeredKinds = new Set<string>();
  const registerBalance = (provider: PluginBalanceProvider): void => {
    if (!provider || typeof provider.kind !== "string" || typeof provider.read !== "function")
      throw new Error("Плагин вернул некорректный провайдер баланса");
    const declaration = declared.get(provider.kind);
    if (options.balances && !declaration)
      throw new Error(`Вид ${provider.kind} не объявлен в contributes.balances`);
    registeredKinds.add(provider.kind);
    const dispose = registerBalanceResolver({
      kind: provider.kind,
      read: (context) => provider.read(context),
      ...(declaration?.title ? { title: declaration.title } : {}),
      ...(declaration?.description ? { description: declaration.description } : {}),
      ...(declaration?.url ? { url: declaration.url } : {}),
      ...(declaration?.model ? { model: declaration.model } : {}),
      ...(options.plugin ? { plugin: options.plugin } : {}),
    });
    scope.add(dispose);
  };
  const registeredUsageKinds = new Set<string>();
  const registerUsageResolver = (provider: PluginUsageProvider): void => {
    if (!provider || typeof provider.kind !== "string" || typeof provider.read !== "function")
      throw new Error("Плагин вернул некорректный провайдер расхода");
    const declaration = declaredUsage.get(provider.kind);
    if (options.usage && !declaration)
      throw new Error(`Вид ${provider.kind} не объявлен в contributes.usage`);
    registeredUsageKinds.add(provider.kind);
    const dispose = registerProviderUsage({
      kind: provider.kind,
      read: (context) => provider.read(context),
      ...(declaration?.title ? { title: declaration.title } : {}),
      ...(declaration?.description ? { description: declaration.description } : {}),
      ...(declaration?.url ? { url: declaration.url } : {}),
      ...(declaration?.model ? { model: declaration.model } : {}),
      ...(options.plugin ? { plugin: options.plugin } : {}),
    });
    scope.add(dispose);
  };
  const requireEntry = createRequire(entry);
  const project = options.plugin ? parseProjectPluginId(options.plugin) : null;
  const scopedProjectId = project?.projectId ?? (process.env.PROJECTOR_PLUGIN_PROJECT || undefined);
  const scopedProjectRoot =
    options.projectRoot ??
    (scopedProjectId ? process.env.PROJECTOR_PLUGIN_ROOT || undefined : undefined);
  const scopedCreateAcpBackend: typeof createAcpBackend = project
    ? (program) => {
        const scopedId = projectPluginId(project.projectId, program.id);
        return createAcpBackend({
          ...program,
          id: scopedId,
          terminal: {
            program: program.id,
            executable: program.id,
            title: program.label,
            ...program.terminal,
          },
        });
      }
    : createAcpBackend;
  const api: PluginCodeApi = {
    version: 1,
    ...(scopedProjectId ? { projectId: scopedProjectId } : {}),
    ...(scopedProjectRoot ? { projectRoot: scopedProjectRoot } : {}),
    require: (specifier) => requireEntry(specifier) as unknown,
    createAcpBackend: scopedCreateAcpBackend,
    acp: {
      createPlainDialect,
      extendPlainDialect,
      inputOf,
      isOver,
      readCompaction,
      shorten,
      uuidV7Time,
    },
    host: {
      env: agentEnv,
      clearEnv: (names) => clearSessionEnv(names),
      assertProject: assertHostProject,
      attachedImages,
      promptWithHistory: (message, history, context) =>
        promptWithHistory(message, history, context),
      registerInjector,
      createReplay,
      sessionListLimit: SESSION_LIST_LIMIT,
      projectRoot: async (projectId) => {
        if (typeof projectId !== "string") return undefined;
        const target = projectId.trim();
        if (!target) return undefined;
        try {
          return await resolveProjectRoot(target);
        } catch {
          return undefined;
        }
      },
      runHosted: (options, handle, agentId, injectable) => {
        if (!options.cwd) throw new Error("Агент работает внутри проекта: откройте чат в проекте");
        return runHostedAgent(
          options,
          handle,
          {
            runner: RUNNER,
            cwd: options.cwd,
            env: {
              ...agentEnv(),
              PROJECTOR_PLUGIN_ENTRY: entry,
              PROJECTOR_PLUGIN_HASH: hash ?? "",
              PROJECTOR_PLUGIN_AGENT: agentId,
              ...(scopedProjectId ? { PROJECTOR_PLUGIN_PROJECT: scopedProjectId } : {}),
              ...(scopedProjectRoot ? { PROJECTOR_PLUGIN_ROOT: scopedProjectRoot } : {}),
            },
          },
          injectable,
        );
      },
    },
    features: { enabled: featureEnabled, prompt: featurePrompt },
    roles: { context: roleContext, sharedSkills: sharedSkillsTextFor },
    widgets: {
      trustedProject: (projectId) => trustedProjectWidgets(projectId),
      guide: (widgets) => renderWidgetGuide(widgets as Parameters<typeof renderWidgetGuide>[0]),
    },
    mcp: {
      configs: (cwd) => mcpServerConfigs(cwd),
      byNames: (configs, names) => mcpConfigsForNames(configs, names),
      ide: ideMcpServer,
    },
    network: {
      assertUsageRegion: (timeoutMs = 10_000) => assertUsageNetworkContext(timeoutMs),
    },
    providers: { registerBalance, registerUsageResolver },
    http: { register: registerRoute },
    agents: {
      guards: {
        register(guard) {
          const dispose = registerAgentGuard(options.plugin ?? entry, guard);
          scope.add(dispose);
          return dispose;
        },
      },
    },
    settings: options.settings ?? {
      get: async () => undefined,
      getAll: async () => ({}),
      getSecret: async () => undefined,
    },
    onDispose: (dispose) => scope.add(dispose),
    signal: scope.signal,
  };
  const result = (await factory(api)) as unknown;
  const moduleResult =
    result && typeof result === "object" && !Array.isArray(result)
      ? (result as { agents?: unknown; balances?: unknown })
      : null;
  const agents = Array.isArray(result)
    ? result
    : usesCreatePlugin || (options.http?.length && result === undefined)
      ? ((moduleResult?.agents as unknown) ?? [])
      : undefined;
  const balances = Array.isArray(result) ? [] : moduleResult?.balances;
  if (!Array.isArray(agents))
    throw new Error(
      "createPlugin(api) должен вернуть массив агентов или объект { agents, balances }",
    );
  if (Array.isArray(balances))
    for (const provider of balances) registerBalance(provider as PluginBalanceProvider);
  const missing = [...declared.keys()].filter((kind) => !registeredKinds.has(kind));
  if (missing.length)
    throw new Error(`Плагин не зарегистрировал баланс для видов: ${missing.join(", ")}`);
  const missingUsage = [...declaredUsage.keys()].filter((kind) => !registeredUsageKinds.has(kind));
  if (missingUsage.length)
    throw new Error(`Плагин не зарегистрировал расход для видов: ${missingUsage.join(", ")}`);
  const missingRoutes = [...declaredRoutes.keys()].filter((id) => !registeredRoutes.has(id));
  if (missingRoutes.length)
    throw new Error(`Плагин не зарегистрировал маршруты: ${missingRoutes.join(", ")}`);
  for (const item of agents) {
    const backend = item as Partial<AgentBackend> | null;
    if (
      !backend ||
      typeof backend !== "object" ||
      typeof backend.id !== "string" ||
      typeof backend.label !== "string" ||
      typeof backend.run !== "function"
    )
      throw new Error("Плагин вернул некорректного агента");
  }
  return agents as AgentBackend[];
}
