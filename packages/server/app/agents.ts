import {
  configureAgentUsageLimits,
  listAgentBackends,
  registerAgentBackend,
  stopPluginAgents,
  unregisterAgentBackend,
  type AgentBackend,
} from "../modules/agent/index.ts";
import { configureServiceRouteResolver } from "../modules/agent-roles/index.ts";
import { resolveOptionalRoute } from "../modules/agent-routers/index.ts";
import { configureAgentPreferences } from "../modules/preferences/index.ts";
import { configureTerminalPrograms } from "../modules/terminal/index.ts";
import { antigravityBackend } from "../modules/agents/antigravity/index.ts";
import { unregisterAcpProgram, warmAcpLaunchEnv } from "../modules/agents/acp/index.ts";
import { codexBackend } from "../modules/agents/codex/index.ts";
import { kimiBackend } from "../modules/agents/kimi/index.ts";
import { opencodeBackend } from "../modules/agents/opencode/index.ts";
import {
  clearPluginBalances,
  createPluginAgent,
  loadCodeAgents,
  type PluginServerSettingsApi,
} from "../modules/agents/plugin/index.ts";
import { projectorBackend } from "../modules/agents/projector/index.ts";
import {
  isPluginIconFile,
  isProjectPluginId,
  type PluginAgentContribution,
} from "@ai-projector/core/modules/plugins/index.ts";
import {
  configurePluginCode,
  discoverPlugins,
  readPluginIcon,
  readPluginSecretValue,
  readPluginSettings,
  type PluginCandidate,
  type PluginCodeDiagnostic,
} from "../modules/plugins/index.ts";
import { registerUsageLogReader, unregisterUsageLogReader } from "../modules/usage-log/index.ts";
import { readWatchedUsage, startUsageWatch } from "../modules/usage-watch/index.ts";
import {
  beginPluginRoutes,
  dropPluginRoutes,
  pluginRoutePlugins,
} from "../modules/plugin-routes/index.ts";
import { registerBuiltinAgentFeatures } from "./features.ts";
import { hotState, readHotState, setHotState } from "../modules/hot-state/index.ts";

/** Plugin agent id → package id. Built-ins are everything else in the registry. */
const pluginAgents = hotState("projectorPluginAgents", () => new Map<string, string>());
const pluginAgentHashes = hotState(
  "projectorPluginAgentHashes",
  () => new Map<string, string | undefined>(),
);
let ready: Promise<void> | undefined;

/** A backend that owns a native journal brings its analytics reader with it. */
function registerBackendUsageLog(backend: AgentBackend): void {
  if (!backend.usageLog) return;
  registerUsageLogReader({ ...backend.usageLog, agent: backend.id });
}

/**
 * The agents this server offers. The composition is the only place that names them: each agent
 * module stays independent and the generic core never imports one. Registering again replaces.
 */
export function registerBuiltinAgents(): void {
  const builtins = [
    projectorBackend,
    codexBackend,
    opencodeBackend,
    kimiBackend,
    antigravityBackend,
  ];
  registerAgentBackend(projectorBackend, { asDefault: true });
  for (const backend of builtins.slice(1)) registerAgentBackend(backend);
  // Native journals live on the backend itself: built-ins and plugin code use one path.
  for (const backend of builtins) registerBackendUsageLog(backend);
  // The settings ask the live registry instead of keeping their own copy of the list.
  configureAgentPreferences({
    programs: () => listAgentBackends().flatMap(({ program }) => (program ? [program] : [])),
    toggleable: () =>
      listAgentBackends()
        .filter(({ builtin }) => !builtin)
        .map(({ id }) => id),
  });
  // Terminal programs come from the same registry; no list of agents lives in the terminal.
  configureTerminalPrograms(
    (program) =>
      listAgentBackends().find((backend) => backend.terminal?.program === program)?.terminal,
  );
  // Quota failures without a reset of their own ask the shared limits watch for the reset.
  configureAgentUsageLimits((backend) => readWatchedUsage(backend, { fresh: "auto" }));
  // Service roles resolve router targets through the shared router engine without a module cycle.
  configureServiceRouteResolver(resolveOptionalRoute);
  // Plugin agents join the same registry. Discovery is async, so the first API request waits.
  configurePluginCode(applyPluginCatalog);
  ready = undefined;
  void syncPluginAgents();
}

interface ResolvedAgent {
  plugin: string;
  candidate: PluginCandidate;
  agent: PluginAgentContribution;
  backend: AgentBackend;
}

/** Fills presentation and limits the manifest declared but the code backend may have left out. */
async function applyDescriptor(
  backend: AgentBackend,
  candidate: PluginCandidate,
  agent: PluginAgentContribution,
): Promise<void> {
  if (!backend.defaultFeatures && agent.defaultFeatures?.length)
    backend.defaultFeatures = [...agent.defaultFeatures];
  if (!backend.caption && agent.caption) backend.caption = agent.caption;
  if (agent.icon && isPluginIconFile(agent.icon)) {
    if (!candidate.path) throw new Error("Нет каталога пакета для иконки агента");
    backend.iconSvg = await readPluginIcon(candidate.path, agent.icon);
    delete backend.icon;
  } else if (!backend.icon && agent.icon) backend.icon = agent.icon;
  if (agent.usage?.kind === "command" && !backend.usage) backend.usage = agent.usage;
}

/** Plugins whose balance readers are currently registered; removed packages are cleaned up. */
const pluginBalances = hotState("projectorPluginBalances", () => new Set<string>());

/** Reconciles the registry with the enabled, trusted plugin code. */
async function applyPluginCatalog(candidates: PluginCandidate[]): Promise<PluginCodeDiagnostic[]> {
  const signature = JSON.stringify(candidates);
  const snapshot = readHotState<{ signature: string; diagnostics: PluginCodeDiagnostic[] }>(
    "projectorPluginAgentSnapshot",
  );
  if (snapshot?.signature === signature) return snapshot.diagnostics;
  const diagnostics: PluginCodeDiagnostic[] = [];
  const resolved: ResolvedAgent[] = [];
  for (const candidate of candidates) {
    const plugin = candidate.plugin;
    if (!candidate.server) {
      if (candidate.balances.length) {
        diagnostics.push({
          plugin,
          subject: candidate.balances[0]!.kind,
          message: "Вклады balances требуют projector.server",
        });
        continue;
      }
      if (candidate.usage?.length) {
        diagnostics.push({
          plugin,
          subject: candidate.usage[0]!.kind,
          message: "Вклады usage требуют projector.server",
        });
        continue;
      }
      for (const agent of candidate.agents)
        try {
          const backend = createPluginAgent(agent, candidate.path);
          await applyDescriptor(backend, candidate, agent);
          resolved.push({ plugin, candidate, agent, backend });
        } catch (error) {
          diagnostics.push({
            plugin,
            subject: agent.id,
            message:
              error instanceof Error ? error.message : "Не удалось подготовить агента плагина",
          });
        }
      continue;
    }
    try {
      beginPluginRoutes(plugin);
      const settingFields = candidate.settings ?? [];
      const settingsApi: PluginServerSettingsApi = {
        async get(id) {
          const state = await readPluginSettings(plugin, settingFields);
          return Object.hasOwn(state.values, id) ? state.values[id] : undefined;
        },
        async getAll() {
          const state = await readPluginSettings(plugin, settingFields);
          return state.values;
        },
        getSecret(id) {
          return readPluginSecretValue(plugin, settingFields, id);
        },
      };
      const backends = await loadCodeAgents(candidate.server, candidate.hash, {
        plugin,
        balances: candidate.balances,
        usage: candidate.usage,
        http: candidate.http,
        settings: settingsApi,
      });
      if (candidate.balances.length || candidate.server) pluginBalances.add(plugin);
      const declared = new Map(candidate.agents.map((agent) => [agent.id, agent]));
      for (const backend of backends) {
        const agent = declared.get(backend.id);
        if (!agent) {
          diagnostics.push({
            plugin,
            subject: backend.id,
            message: "Код плагина вернул агента, которого нет в манифесте",
          });
          continue;
        }
        await applyDescriptor(backend, candidate, agent);
        resolved.push({ plugin, candidate, agent, backend });
      }
      for (const agent of candidate.agents)
        if (!backends.some((backend) => backend.id === agent.id))
          diagnostics.push({
            plugin,
            subject: agent.id,
            message: "Код плагина не вернул заявленного агента",
          });
    } catch (error) {
      clearPluginBalances(plugin);
      pluginBalances.delete(plugin);
      dropPluginRoutes(plugin);
      const message = error instanceof Error ? error.message : "Не удалось загрузить код плагина";
      for (const agent of candidate.agents)
        diagnostics.push({ plugin, subject: agent.id, message });
      for (const balance of candidate.balances)
        diagnostics.push({ plugin, subject: balance.kind, message });
      for (const usage of candidate.usage ?? [])
        diagnostics.push({ plugin, subject: usage.kind, message });
      for (const route of candidate.http) diagnostics.push({ plugin, subject: route.id, message });
    }
  }

  // A disabled, removed or broken package must not keep its balance reader in the process.
  const active = new Set(candidates.map((candidate) => candidate.plugin));
  for (const plugin of pluginBalances) {
    if (active.has(plugin)) continue;
    clearPluginBalances(plugin);
    pluginBalances.delete(plugin);
  }
  for (const plugin of pluginRoutePlugins()) {
    // Project routes are reconciled by project-plugins, not by the user-wide catalog.
    if (isProjectPluginId(plugin) || active.has(plugin)) continue;
    dropPluginRoutes(plugin);
  }

  const builtins = listAgentBackends().filter(({ id }) => !pluginAgents.has(id));
  const usedIds = new Set(builtins.map(({ id }) => id));
  const usedPrograms = new Set(builtins.flatMap(({ program }) => (program ? [program] : [])));
  const accepted = new Map<string, ResolvedAgent>();
  for (const entry of resolved) {
    const id = entry.backend.id;
    const program = entry.backend.program ?? entry.agent.program ?? entry.agent.terminal?.program;
    if (usedIds.has(id)) {
      diagnostics.push({
        plugin: entry.plugin,
        subject: id,
        message: `Идентификатор агента уже занят: ${id}`,
      });
      continue;
    }
    if (program !== undefined && usedPrograms.has(program)) {
      diagnostics.push({
        plugin: entry.plugin,
        subject: id,
        message: `Терминальная программа уже занята: ${program}`,
      });
      continue;
    }
    usedIds.add(id);
    if (program !== undefined) usedPrograms.add(program);
    accepted.set(id, entry);
  }

  const removed = [...pluginAgents.keys()].filter((id) => {
    const next = accepted.get(id);
    return (
      !next ||
      next.plugin !== pluginAgents.get(id) ||
      next.candidate.hash !== pluginAgentHashes.get(id)
    );
  });
  await stopPluginAgents(removed, () => {
    for (const id of removed) {
      unregisterAgentBackend(id);
      if (!accepted.has(id)) unregisterAcpProgram(id);
      unregisterUsageLogReader(id);
      pluginAgents.delete(id);
      pluginAgentHashes.delete(id);
    }
  });
  for (const [id, entry] of accepted) {
    try {
      registerAgentBackend(entry.backend, { asDefault: false });
      registerBackendUsageLog(entry.backend);
      pluginAgents.set(id, entry.plugin);
      pluginAgentHashes.set(id, entry.candidate.hash);
    } catch (error) {
      diagnostics.push({
        plugin: entry.plugin,
        subject: id,
        message: error instanceof Error ? error.message : "Не удалось зарегистрировать агента",
      });
    }
  }
  registerBuiltinAgentFeatures();
  // Plugin agents join the same limits watch as the built-ins: arm the ones read never yet.
  startUsageWatch();
  setHotState("projectorPluginAgentSnapshot", { signature, diagnostics });
  return diagnostics;
}

/** Loads the plugin catalog once and lets its agents join the registry. */
export function syncPluginAgents(): Promise<void> {
  ready = Promise.all([
    discoverPlugins().catch((error: unknown) => {
      console.error(
        "Плагины-агенты:",
        error instanceof Error ? error.message : "не удалось прочитать каталог",
      );
    }),
    warmAcpLaunchEnv().catch(() => undefined),
  ]).then(() => undefined);
  return ready;
}

/** The first API request waits for the plugin agents; tests without a composition resolve at once. */
export function ensureAgentsReady(): Promise<void> {
  return ready ?? Promise.resolve();
}
