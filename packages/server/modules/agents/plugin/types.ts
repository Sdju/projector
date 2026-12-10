import type { AgentRunHandle, AgentRunOptions, createReplay } from "../../agent/index.ts";
import type { McpServerConfig } from "../../agent-mcp/index.ts";
import type { PluginRouteRegistration } from "../../plugin-routes/index.ts";
import type { AgentGuardRegistration } from "../../agent-guards/index.ts";
import type { PluginHttpContribution } from "@ai-projector/core/modules/plugins/index.ts";
import type {
  ProviderBalanceContext,
  ProviderBalanceReading,
  ProviderUsage,
  ProviderUsageContext,
} from "../../providers/index.ts";
import type {
  createAcpBackend,
  createPlainDialect,
  extendPlainDialect,
  inputOf,
  isOver,
  readCompaction,
  shorten,
  uuidV7Time,
} from "../acp/index.ts";

type AgentHistory = NonNullable<AgentRunOptions["history"]>;

/** Host services a trusted agent plugin may call; the plugin stays a module of its own. */
export interface PluginHostApi {
  env(): Record<string, string | undefined>;
  clearEnv(names: readonly string[]): string[];
  assertProject(cwd: string, label: string): Promise<void>;
  attachedImages(
    parts: AgentRunOptions["parts"],
  ): Promise<{ name: string; mime: string; data: string }[]>;
  promptWithHistory(message: string, history: AgentHistory, context?: string): string;
  registerInjector(
    messageId: string,
    deliver: (text: string, inputId?: string) => boolean | Promise<boolean>,
  ): (() => void) | undefined;
  createReplay(agent: string, sessionId: string): ReturnType<typeof createReplay>;
  readonly sessionListLimit: number;
  /** Resolves the realpath of a registered project by its id, or `undefined` if unknown. */
  projectRoot(projectId: string): Promise<string | undefined>;
  runHosted(
    options: AgentRunOptions,
    handle: AgentRunHandle,
    agentId: string,
    injectable?: string,
  ): Promise<void>;
}

/** The abilities the chat switched on for an agent, with the catalog's own texts. */
export interface PluginFeatureApi {
  enabled(agentId: string, featureId: string, features?: string[]): Promise<boolean>;
  prompt(agentId: string, features?: string[], extra?: string): Promise<string>;
}

/** The chat role: its instructions and the files of its skills. */
export interface PluginRoleApi {
  context(role: AgentRunOptions["role"], cwd?: string): Promise<string>;
  /** Every skill Projector finds in the folder, as names, paths and descriptions. */
  sharedSkills(cwd?: string): Promise<string>;
}

/** Project widgets: only the user's trusted definitions reach an agent. */
export interface PluginWidgetApi {
  trustedProject(projectId?: string): Promise<unknown[]>;
  guide(widgets: readonly unknown[]): string;
}

/** MCP servers of the user, the project and Projector itself. */
export interface PluginMcpApi {
  configs(cwd?: string): Promise<McpServerConfig[]>;
  byNames(configs: readonly McpServerConfig[], names?: readonly string[]): McpServerConfig[];
  ide(projectId: string): {
    name: string;
    command: string;
    args: string[];
    env: Record<string, string>;
  };
}

/** One provider kind a plugin brings a money-balance reader for. */
export interface PluginBalanceProvider {
  kind: string;
  read(context: ProviderBalanceContext): Promise<ProviderBalanceReading> | ProviderBalanceReading;
}

/** One provider kind a plugin brings a usage/quota reader for. */
export interface PluginUsageProvider {
  kind: string;
  read(context: ProviderUsageContext): Promise<ProviderUsage> | ProviderUsage;
}

/** Provider services a trusted plugin may register; the kind must be in the manifest. */
export interface PluginProviderApi {
  registerBalance(provider: PluginBalanceProvider): void;
  registerUsageResolver(provider: PluginUsageProvider): void;
}

/** HTTP routes a trusted plugin serves under its own `/api/plugins/<key>/` prefix. */
export interface PluginHttpApi {
  register(route: PluginRouteRegistration): void;
}

/** Declarative settings and vault-backed secrets declared in `projector.contributes.settings`. */
export interface PluginServerSettingsApi {
  get(id: string): Promise<string | number | boolean | undefined>;
  getAll(): Promise<Readonly<Record<string, string | number | boolean>>>;
  getSecret(id: string): Promise<string | undefined>;
}

/** Tool-call guards registered by a trusted server plugin; automatically disposed on teardown. */
export interface PluginAgentGuardsApi {
  register(guard: AgentGuardRegistration): () => void;
}

export interface PluginAgentsApi {
  guards: PluginAgentGuardsApi;
}

/** Network checks owned by the server, so a plugin never probes the region itself. */
export interface PluginNetworkApi {
  assertUsageRegion(timeoutMs?: number): Promise<void>;
}

/** The narrow runtime a trusted server-side plugin receives; types are its own business. */
export interface PluginCodeApi {
  version: 1;
  /** Project owning this `.projector/plugins` package, or `undefined` for a global plugin. */
  readonly projectId?: string;
  /** Realpath of the owning project root, or `undefined` for a global plugin. */
  readonly projectRoot?: string;
  require(specifier: string): unknown;
  createAcpBackend: typeof createAcpBackend;
  acp: {
    createPlainDialect: typeof createPlainDialect;
    extendPlainDialect: typeof extendPlainDialect;
    inputOf: typeof inputOf;
    isOver: typeof isOver;
    readCompaction: typeof readCompaction;
    shorten: typeof shorten;
    uuidV7Time: typeof uuidV7Time;
  };
  host: PluginHostApi;
  features: PluginFeatureApi;
  roles: PluginRoleApi;
  widgets: PluginWidgetApi;
  mcp: PluginMcpApi;
  network: PluginNetworkApi;
  providers: PluginProviderApi;
  http: PluginHttpApi;
  agents: PluginAgentsApi;
  settings: PluginServerSettingsApi;
  onDispose(dispose: () => void): void;
  readonly signal: AbortSignal;
}

/** A balance kind declared by the package; the runtime checks registrations against it. */
export interface PluginBalanceDeclaration {
  kind: string;
  title?: string;
  description?: string;
  url?: string;
  model?: string;
}

export interface PluginCodeLoadOptions {
  plugin?: string;
  projectRoot?: string;
  balances?: readonly PluginBalanceDeclaration[];
  usage?: readonly PluginBalanceDeclaration[];
  http?: readonly PluginHttpContribution[];
  settings?: PluginServerSettingsApi;
}
