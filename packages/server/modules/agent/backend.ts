/** The permission policy of the chat; each backend defines its own values. */
export type AgentPermissionMode = string;

/** Operations and context policy published by the running backend adapter. */
export interface AgentCapabilities {
  /** The run is held by its own host process, so a server restart or hot reload does not stop it. */
  hosted?: boolean;
  inject?: boolean;
  branchSession?: boolean;
  rewindFiles?: boolean;
  editSessions?: boolean;
  deleteSessions?: boolean;
  compact?: { command: string; hintAt: number; autoAt: number };
}

import type { JudgeOverride } from "@ai-projector/core/modules/agent-judge/index.ts";
import type { AgentRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import type { AgentHistoryTurn } from "../providers/index.ts";
import type {
  AgentUsageWindowDefinition,
  UsageLogReader,
} from "@ai-projector/core/modules/usage-analytics/index.ts";
import type {
  AgentControl,
  AgentSelection,
  AgentSessionInfo,
  AgentSessionTurn,
} from "./controls.ts";
import type {
  ApprovalAnswer,
  ApprovalRequest,
  CommandRequest,
  QuestionAnswer,
  QuestionRequest,
  SecretRequest,
} from "./command-bridge.ts";

export type AgentEventName =
  | "checkpoint"
  | "command-request"
  | "context"
  | "usage"
  | "commands"
  | "controls"
  | "permission-request"
  | "judge"
  | "question-request"
  | "secret-request"
  | "run"
  | "worktree"
  | "status"
  | "session"
  | "input"
  | "notice"
  | "text"
  | "tool"
  | "tool-output"
  | "tool-result"
  | "task"
  | "thought"
  | "project"
  | "done"
  | "error";

export type AgentEmitter = (event: AgentEventName, data: unknown) => void;

/** Which agent serves the chat: the id a backend registered with (see `registry.ts`). */
export type AgentBackendId = string;

/** A run whose agent process lives outside the server, so a server restart can rejoin it. */
export interface AgentRunHandle {
  id: string;
  /** Replay the run an earlier server started instead of starting the agent. */
  attach: boolean;
}

/** A range of lines in a file, both ends included and counted from 1. */
export interface FileRange {
  from: number;
  to: number;
}

/** A message as the user wrote it: text with project files, images and commands between it. */
export type MessagePart =
  | { type: "text"; text: string }
  | { type: "file"; path: string; directory?: boolean; range?: FileRange }
  | { type: "image"; id: string; name: string; mime: string }
  | { type: "command"; name: string };

/** A slash command of an agent: `/name`, typed at the start of a message. */
export interface AgentCommand {
  name: string;
  description?: string;
  hint?: string;
}

export interface AgentRunOptions {
  run?: AgentRunHandle;
  /** Defaults to `projector`. */
  backend?: AgentBackendId;
  permissionMode?: AgentPermissionMode;
  /** Model, effort and mode chosen in the chat, by control id. */
  selection?: AgentSelection;
  /** The chat role the run belongs to; its prompt, skills and MCP choice apply to this run. */
  role?: AgentRoleSnapshot;
  /** Reusable router id that selected (or will fail over) the execution target. */
  routerId?: string;
  message: string;
  /** `message` with its chips; the text already names every file (`@path`). */
  parts?: MessagePart[];
  /** The project the chat belongs to, when it has one; the IDE MCP server needs it. */
  projectId?: string;
  /** The chat key a side question belongs to; absent for normal turns. */
  chat?: string;
  /** The live command scope of that chat (`editor:<projectId>`), used by side-question tools. */
  scope?: string;
  /**
   * A side question: a read-only answer that is not a chat turn. The backend must not write
   * history, start a run record or ask the user; it may only read the current state.
   */
  side?: boolean;
  cwd?: string;
  commands?: (request: CommandRequest) => Promise<unknown>;
  /** The server itself serves the bot command subset for an unattended bot turn. */
  serverCommands?: boolean;
  /** `commands` puts the server's own catalog ahead of the page (a universal bot's Home Chat). */
  commandOverlay?: boolean;
  /** Asks the user before a sensitive tool runs; absent when the client cannot show a prompt. */
  approve?: (request: ApprovalRequest) => Promise<ApprovalAnswer>;
  /** Puts a question to the user; absent when the client cannot show one. */
  ask?: (request: QuestionRequest) => Promise<QuestionAnswer>;
  /** Asks the user for a secret to store directly; absent when the client cannot show one. */
  secret?: (request: SecretRequest) => Promise<string | null>;
  history?: AgentHistoryTurn[];
  /** Native conversation of the backend (Claude Code session ID) to continue instead of `history`. */
  sessionId?: string;
  /**
   * Feature ids enabled for this chat, overriding the user's defaults; an empty list means none.
   * Absent means the defaults from `agent/features.json`.
   */
  features?: string[];
  /** The chat's own Judge settings; absent means the global ones. */
  judge?: JudgeOverride;
  /** The message's own ID (a UUID): the transcript keeps it, so files can be rewound to it later. */
  messageId?: string;
  /**
   * Where in `sessionId` the conversation stands: the transcript position after the last answer
   * the user keeps. A session that has moved past it is branched from there, not continued.
   */
  tail?: string;
  providerId?: string;
  abort?: AbortSignal;
  emit: AgentEmitter;
}

/**
 * A terminal program that opens an agent: the program id the client and the session use, the
 * executable the PTY runs, and the title of the tab.
 */
export interface AgentTerminal {
  /** Program id of the terminal, shared by the client and the session. */
  program: string;
  /** Executable the PTY starts; it may differ from the program id. */
  executable: string;
  /** Title of the terminal tab. */
  title: string;
}

/** Where the status bar asks for subscription limits; absent when the agent has none. */
export interface AgentUsageCommandProvider {
  kind: "command";
  command: string;
  args?: string[];
  timeoutMs?: number;
}

/** A trusted plugin may answer limits from its own process instead of a separate argv probe. */
export interface AgentUsageFunctionProvider {
  kind: "function";
  /** Returns the same JSON a command provider would print; errors become an unavailable answer. */
  read(checkedAt: number): unknown;
  timeoutMs?: number;
}

export type AgentUsageProvider = AgentUsageCommandProvider | AgentUsageFunctionProvider;

/**
 * One way of running the chat agent. A backend streams the shared SSE events (`text`, `tool`,
 * `tool-result`, ...) so the client stays agent-agnostic. To add an agent, extend `AgentBackendId`,
 * implement a backend in its own module under `server/modules/agents/` and register it in
 * `server/app/agents.ts`.
 */
export interface AgentBackend {
  id: AgentBackendId;
  /** Set for an agent a project plugin brings: it is listed and may run only in that project. */
  projectId?: string;
  /** Human label for the chat header, the settings and the feature switches. */
  label: string;
  /** One line for the new-session menu; a plugin agent carries its own, built-ins keep theirs client-side. */
  caption?: string;
  /** Allowlisted icon name; the client maps it to a component. */
  icon?: string;
  /** Sanitized SVG from a plugin file; the client mounts it on the + button and usage meter. */
  iconSvg?: string;
  /** Tool names whose `{ todos }` payload is the agent's task list, when it has one. */
  plan?: { tools: string[] };
  /**
   * Terminal program id that opens this agent, when it has one. The settings key the chat mode by
   * program; the built-in Projector agent has no terminal and leaves this out.
   */
  program?: string;
  /** How the agent opens as a terminal; the built-in Projector agent has no terminal. */
  terminal?: AgentTerminal;
  /** The chat process is started by ACP, so its command can be overridden on this machine. */
  launch?: boolean;
  /** The server's own agent: always on, never listed as an external integration. */
  builtin?: true;
  /** Feature ids this agent should have on until the user changes them. */
  defaultFeatures?: readonly string[];
  /** Thin-client agent: never receives injected feature/role prompts, so prompt-only features stay disabled. */
  nativePromptOnly?: boolean;
  /** No native session: a chat turn sends the stored transcript instead of a session id. */
  needsClientHistory?: boolean;
  /** Router candidates choose `provider:model` and read provider quota/balance telemetry. */
  routingTelemetry?: boolean;
  /** Control id that picks the model or provider in the router and role editors. */
  primaryControlId?: string;
  /** Controls are independent of a project folder and may be read without one. */
  globalControls?: boolean;
  capabilities?: AgentCapabilities;
  run(options: AgentRunOptions): Promise<void>;
  /** The program the agent needs is installed; absent when the backend cannot tell beforehand. */
  available?(): boolean;
  /** What the user may tune before a turn (model, effort, mode). */
  controls?(cwd: string): Promise<AgentControl[]>;
  /** Slash commands the agent understands in this project, when it can tell before a turn. */
  commands?(cwd: string): Promise<AgentCommand[]>;
  /** Past conversations of this agent in the project, newest first. */
  sessions?(cwd: string): Promise<AgentSessionInfo[]>;
  /** The messages of one past conversation, to continue it in the chat. */
  loadSession?(cwd: string, sessionId: string): Promise<AgentSessionTurn[]>;
  /** Renames a past conversation or pins it to the top of the list. */
  updateSession?(
    cwd: string,
    sessionId: string,
    change: { title?: string; pinned?: boolean },
  ): Promise<void>;
  /** Removes a past conversation for good. */
  deleteSession?(cwd: string, sessionId: string): Promise<void>;
  /** Puts the project's files back to how they were before a message; `dryRun` only reports. */
  rewindFiles?(
    cwd: string,
    sessionId: string,
    messageId: string,
    dryRun: boolean,
  ): Promise<RewindResult>;
  /** Servers, tools and limits the agent runs with in the project, for the chat to show. */
  mcpServers?(cwd: string): Promise<McpServerInfo[]>;
  /** Where the status bar asks for subscription limits; absent when the agent has none. */
  usage?: AgentUsageProvider;
  /** Labels and pace of the provider's windows; absent uses the generic plugin names. */
  usageWindows?: readonly AgentUsageWindowDefinition[];
  /** Windows charged by this selection. Omit to use all windows, or return [] for none. */
  selectUsageWindows?(
    selection: AgentSelection,
    availableNames: readonly string[],
  ): readonly string[];
  /** Native journal reader for the analytics page; absent when the agent keeps no token log. */
  usageLog?: UsageLogReader;
}

/** What rewinding files changed (or, for a dry run, would change). */
export interface RewindResult {
  ok: boolean;
  error?: string;
  files: string[];
  insertions?: number;
  deletions?: number;
}

export interface McpServerInfo {
  name: string;
  status: string;
  tools: number;
  error?: string;
}
