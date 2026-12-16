/**
 * Types for a trusted server-side plugin. A plugin imports this module with `import type` only;
 * the runtime helpers arrive in the `api` argument of `createAgents(api)`, so the built package
 * stays self-contained and never imports Projector internals at runtime.
 */
export type {
  AgentBackend,
  AgentCommand,
  AgentControl,
  AgentEmitter,
  AgentEventName,
  AgentQuestion,
  AgentRunHandle,
  AgentRunOptions,
  AgentSelection,
  AgentSessionInfo,
  AgentSessionTurn,
  AgentUsageProvider,
  McpServerInfo,
  MessagePart,
  RewindResult,
} from "../agent/index.ts";
export type {
  PluginAgentGuardsApi,
  PluginAgentsApi,
  PluginBalanceProvider,
  PluginCodeApi,
  PluginCodeLoadOptions,
  PluginFeatureApi,
  PluginHostApi,
  PluginMcpApi,
  PluginNetworkApi,
  PluginProviderApi,
  PluginRoleApi,
  PluginServerSettingsApi,
  PluginUsageProvider,
  PluginWidgetApi,
} from "../agents/plugin/index.ts";
export type {
  ProviderBalanceContext,
  ProviderBalanceReading,
  ProviderBalanceResolver,
  ProviderUsage,
  ProviderUsageContext,
  ProviderUsageQuota,
  ProviderUsageResolver,
  ProviderUsageWindow,
} from "../providers/index.ts";
export type {
  AgentGuardCall,
  AgentGuardOnError,
  AgentGuardOutcome,
  AgentGuardRegistration,
  AgentGuardVerdict,
} from "../agent-guards/index.ts";
export type { McpServerConfig, McpSource } from "../agent-mcp/index.ts";
export type {
  AcpCompaction,
  AcpDialect,
  AcpFormAdapter,
  AcpFormField,
  AcpFormOption,
  AcpProgram,
  AcpStreamFailure,
  AcpTaskPatch,
  AcpUpdate,
} from "../agents/acp/index.ts";
export type {
  AgentUsage,
  AgentUsageWindowDefinition,
  UsageCostSource,
  UsageLogEvent,
  UsageLogRead,
  UsageLogReader,
  UsageTokens,
} from "@ai-projector/core/modules/usage-analytics/index.ts";
