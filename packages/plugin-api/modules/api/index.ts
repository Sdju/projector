/**
 * Public author API of browser plugins. The package has no imports from client or server
 * implementations: a plugin bundles this contract (types only, erased at build time) and receives
 * the host implementation as the `api` argument of `activate`.
 */

export const PLUGIN_API_VERSION = 1 as const;

export type PluginApiVersion = typeof PLUGIN_API_VERSION;

export interface Disposable {
  dispose(): void;
}

export type DisposableLike = Disposable | (() => void) | void;

/** Standard CodeMirror/Lezer highlight names a declarative language grammar may emit. */
export type LanguageToken =
  | "keyword"
  | "operatorKeyword"
  | "controlKeyword"
  | "modifier"
  | "operator"
  | "punctuation"
  | "string"
  | "regexp"
  | "escape"
  | "number"
  | "bool"
  | "null"
  | "atom"
  | "comment"
  | "typeName"
  | "className"
  | "namespace"
  | "variableName"
  | "functionName"
  | "propertyName"
  | "tagName"
  | "angleBracket"
  | "attributeName"
  | "attributeValue"
  | "meta"
  | "heading"
  | "link";

/**
 * One ordered regex rule of a streaming grammar. Patterns are JavaScript regular expressions
 * anchored at the current position; the host compiles and applies them itself, so the plugin
 * never supplies a CodeMirror extension object.
 */
export interface LanguageRule {
  pattern: string;
  /** `undefined` consumes the match without a highlight (whitespace). */
  token?: LanguageToken;
}

export interface LanguageRegistration {
  /** Must match a `projector.contributes.languages[].id` entry of the manifest. */
  id: string;
  rules: LanguageRule[];
  /** Match ASCII letters regardless of case. */
  caseInsensitive?: boolean;
}

export interface PluginViewContext {
  /** Project whose workspace shows the view. */
  projectId: string;
  /** Stable device page id (`""` on a direct local page). */
  device: string;
  /** Aborted when the view is closed, replaced or the plugin is disabled. */
  signal: AbortSignal;
  /** Tab parameters from the manifest command or the opener. */
  params: Readonly<Record<string, unknown>>;
  /** URL of a file relative to the browser entry directory, for this version and device. */
  assetUrl(relative: string): string;
  /** Runs a host `ide.*` command in the owning workspace scope. */
  commands: {
    run(id: string, args?: unknown): Promise<unknown>;
  };
  workspace: {
    /** Opens a project file through the workspace host. */
    openFile(path: string, options?: { line?: number; column?: number }): void;
    /** Opens a registered workspace tab by id. */
    openTab(id: string, params?: Record<string, unknown>): void;
  };
}

export type PluginDisposer = () => void;

/**
 * Mounts plugin UI into a host-provided element. The plugin chooses its own renderer; the host
 * unmounts the element and calls the returned disposer. A plugin must not assume Vue.
 */
export interface PanelRegistration {
  id: string;
  mount(
    container: HTMLElement,
    context: PluginViewContext,
  ): DisposableLike | Promise<DisposableLike>;
}

export interface TabRegistration {
  id: string;
  mount(
    container: HTMLElement,
    context: PluginViewContext,
  ): DisposableLike | Promise<DisposableLike>;
}

export type ThemeSettingsValues = Record<string, string | number>;

export interface ThemeSettingsContext {
  /** Aborted when the widget is replaced, closed or the plugin is disabled. */
  signal: AbortSignal;
  assetUrl(this: void, relative: string): string;
  /** Current values and defaults for this theme, identified by its declared field IDs. */
  getValues(): Readonly<ThemeSettingsValues>;
  /** Saves a partial update for this theme and immediately applies accepted values. */
  save(values: ThemeSettingsValues): Promise<Readonly<ThemeSettingsValues>>;
}

export interface ThemeSettingsRegistration {
  /** Local ID of a theme with settings declared in the plugin manifest. */
  id: string;
  mount(
    this: void,
    container: HTMLElement,
    context: ThemeSettingsContext,
  ): DisposableLike | Promise<DisposableLike>;
}

export interface ThemeSettingsApi {
  register(contribution: ThemeSettingsRegistration): Disposable;
}

export interface CommandRegistration {
  /** Full command id: use `api.commands.prefix + "format"`. */
  id: string;
  title: string;
  description: string;
  arguments?: Record<string, string>;
  run(args?: unknown): unknown;
}

export interface LanguageApi {
  register(contribution: LanguageRegistration): Disposable;
}

export interface PanelApi {
  register(contribution: PanelRegistration): Disposable;
}

export interface TabApi {
  register(contribution: TabRegistration): Disposable;
}

export interface CommandApi {
  /** Package-owned namespace, including the final dot. */
  readonly prefix: string;
  register(contribution: CommandRegistration): Disposable;
}

/** One item of the agent's own task list, as the chat pins and shows it. */
export interface AgentPlanItem {
  content: string;
  status: "pending" | "in_progress" | "completed";
  active?: string;
}

/** A tool call a plan reader may recognize. */
export interface AgentPlanCall {
  name: string;
  input?: string;
}

/**
 * Reads one tool call as a task list: `undefined` when the call does not carry one, `[]` when the
 * agent cleared the list.
 */
export type AgentPlanReader = (call: AgentPlanCall) => AgentPlanItem[] | undefined;

export interface AgentToolCallInfo {
  name: string;
  input?: string;
  kind?: string;
}

export type AgentUsageTone = "spare" | "normal" | "hot" | "over";

export interface AgentUsageMountContext {
  agentId: string;
  title: string;
  usageUrl?: string;
  device: string;
  signal: AbortSignal;
  assetUrl(relative: string): string;
  commands: {
    run(id: string, args?: unknown): Promise<unknown>;
  };
  publishSummary(remaining: number | null, tone?: AgentUsageTone | null): void;
}

export interface AgentClientRegistration {
  id: string;
  plan?: AgentPlanReader;
  mountUsage?(
    container: HTMLElement,
    context: AgentUsageMountContext,
  ): DisposableLike | Promise<DisposableLike>;
  toolLabel?(call: AgentToolCallInfo): string | undefined;
}

export interface AgentClientApi {
  register(contribution: AgentClientRegistration): Disposable;
}

export type PluginSettingValue = string | number | boolean;

export type PluginSettingsValues = Record<string, PluginSettingValue>;

/**
 * Declarative settings declared in `projector.contributes.settings`.
 * Regular values live in `plugins/data/<package-key>/settings.json`; `secret` fields live in the
 * host secret vault and are never returned to browser code (only `hasSecret` presence check).
 */
export interface PluginSettingsApi {
  /** Resolved setting value (saved → schema default → `undefined`). */
  get(id: string): Promise<PluginSettingValue | undefined>;
  /** All resolved non-secret settings declared by this package. */
  getAll(): Promise<Readonly<PluginSettingsValues>>;
  /** Updates a declared non-secret setting; pass `null` to reset to schema default. */
  set(id: string, value: PluginSettingValue | null): Promise<void>;
  /** Returns whether a declared `secret` field is currently configured in the host vault. */
  hasSecret(id: string): Promise<boolean>;
}

/**
 * Package-scoped key-value state kept on disk by the device that owns the package. Values are
 * plain JSON; all keys of one package share a 1 MB quota. Storage survives disabling and version
 * changes and is removed together with a managed installation.
 */
export interface PluginStorageApi {
  /** `undefined` when the key was never written. */
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

/** Plain snapshot of a mounted chat message exposed to browser plugins (no internal reactive state). */
export interface ChatMessageSnapshot {
  readonly turnId: string;
  readonly role: "user" | "assistant";
  readonly at: number;
  readonly text: string;
  readonly streaming: boolean;
  readonly projectId: string;
  readonly element: HTMLElement;
}

/** Event-driven chat message hooks for browser plugins (replaces MutationObserver). */
export interface PluginChatApi {
  /** Invoked for each currently mounted message and every new message as it mounts. */
  onMessageMount(cb: (snapshot: ChatMessageSnapshot) => void): Disposable;
  /** Invoked when a mounted message's text or streaming state changes. */
  onMessageUpdate(cb: (snapshot: ChatMessageSnapshot) => void): Disposable;
  /** Invoked when a mounted message unmounts (chat switch or removal). */
  onMessageUnmount(cb: (turnId: string) => void): Disposable;
  /** Snapshot of all currently mounted messages. */
  getMessages(): readonly ChatMessageSnapshot[];
}

export interface OverlayMountContext {
  device: string;
  signal: AbortSignal;
  assetUrl(relative: string): string;
  commands: {
    run(id: string, args?: unknown): Promise<unknown>;
  };
}

export interface OverlayRegistration {
  id: string;
  mount(
    this: void,
    container: HTMLElement,
    context: OverlayMountContext,
  ): DisposableLike | Promise<DisposableLike>;
}

/** Global `shell.overlay` layer for floating plugin UI (tooltips, mascots, HUDs). */
export interface PluginOverlayApi {
  register(contribution: OverlayRegistration): Disposable;
}

export type PluginHostFeature =
  | "settings"
  | "storage"
  | "http"
  | "chat.hooks"
  | "chat.data-attrs"
  | "notify"
  | "overlays.shell";

export interface PluginApi {
  readonly apiVersion: PluginApiVersion;
  readonly packageName: string;
  readonly packageVersion: string;
  /** The project that keeps this package in `.projector/plugins`, when it is not user-wide. */
  readonly projectId?: string;
  readonly device: string;
  /** Additive capability probe for evolving `apiVersion: 1` hosts. */
  has(feature: PluginHostFeature | (string & {})): boolean;
  /** Show a transient plain-text notice near the focused control. Defaults to success. */
  notify(text: string, kind?: "success" | "error"): void;
  /** URL relative to the browser entry directory; relative paths only. */
  assetUrl(relative: string): string;
  readonly languages: LanguageApi;
  readonly panels: PanelApi;
  readonly tabs: TabApi;
  readonly themeSettings: ThemeSettingsApi;
  readonly commands: CommandApi;
  readonly agents: AgentClientApi;
  readonly chat: PluginChatApi;
  readonly overlays: PluginOverlayApi;
  readonly storage: PluginStorageApi;
  readonly settings: PluginSettingsApi;
  /**
   * Device-aware URL under this package's `/api/plugins/<key>/` prefix. The server matches the
   * path against the declared routes; a missing route answers 404.
   */
  httpUrl(path: string): string;
  /** Registers cleanup of this activation scope. */
  onDispose(dispose: PluginDisposer): void;
  readonly signal: AbortSignal;
}

export interface Plugin {
  apiVersion: PluginApiVersion;
  activate(api: PluginApi): DisposableLike | Promise<DisposableLike>;
}

/** Identity helper for editors and examples; the runtime also accepts a plain object. */
export function definePlugin(plugin: Plugin): Plugin {
  return plugin;
}
