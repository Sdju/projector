import { resolve } from "node:path";
import {
  isPluginIconFile,
  type PluginAgentContribution,
} from "@ai-projector/core/modules/plugins/index.ts";
import type { AgentBackend } from "../../agent/index.ts";
import { createAcpBackend, usageReportOf, type AcpProgram } from "../acp/index.ts";

const pluginRootPlaceholder = "${plugin}";

function resolveAgentArgs(args: string[] | undefined, pluginRoot: string | undefined): string[] {
  if (!args?.length) return [];
  if (args.every((arg) => !arg.includes(pluginRootPlaceholder))) return [...args];
  if (!pluginRoot) throw new Error("Агент использует ${plugin}, но корень пакета неизвестен");
  const root = resolve(pluginRoot);
  return args.map((arg) => arg.replaceAll(pluginRootPlaceholder, () => root));
}

/**
 * A plugin's declarative ACP agent: the manifest names the command and its terminal, so the
 * adapter accepts projector/usage regardless of the optional usageReporting metadata.
 */
export {
  createServerScope,
  disposePluginScope,
  replacePluginScope,
  type ServerPluginScope,
} from "./scope.ts";
export {
  clearPluginBalances,
  loadCodeAgents,
  type PluginAgentGuardsApi,
  type PluginAgentsApi,
  type PluginBalanceDeclaration,
  type PluginBalanceProvider,
  type PluginCodeApi,
  type PluginCodeLoadOptions,
  type PluginFeatureApi,
  type PluginHostApi,
  type PluginMcpApi,
  type PluginNetworkApi,
  type PluginProviderApi,
  type PluginRoleApi,
  type PluginServerSettingsApi,
  type PluginUsageProvider,
  type PluginWidgetApi,
} from "./code.ts";

export function createPluginAgent(
  agent: PluginAgentContribution,
  pluginRoot?: string,
): AgentBackend {
  if (!agent.command) throw new Error("Декларативный агент плагина должен указать command");
  const program = agent.program ?? agent.id;
  const acp: AcpProgram = {
    id: agent.id,
    label: agent.title,
    command: agent.command,
    args: resolveAgentArgs(agent.args, pluginRoot),
    ...(agent.binary === undefined ? {} : { binary: agent.binary }),
    terminal: {
      program,
      executable: agent.terminal?.executable ?? program,
      title: agent.terminal?.title ?? agent.title,
      ...agent.terminal,
    },
    ...(agent.clientCapabilities === undefined
      ? {}
      : { clientCapabilities: agent.clientCapabilities }),
    notifications: {
      "projector/usage": (options, params) => {
        const report = usageReportOf(params);
        if (report) options.emit("usage", report);
      },
    },
  };
  const backend = createAcpBackend(acp);
  if (agent.caption) backend.caption = agent.caption;
  if (agent.icon && !isPluginIconFile(agent.icon)) backend.icon = agent.icon;
  if (agent.usage?.kind === "command") backend.usage = agent.usage;
  if (agent.defaultFeatures?.length) backend.defaultFeatures = [...agent.defaultFeatures];
  return backend;
}
