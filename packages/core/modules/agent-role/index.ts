/**
 * A named preset of an agent's model and settings. Service roles sit beside a chat and make one
 * small call; chat roles will describe a whole conversation. The contract is
 * shared by the settings, the API and the server-side resolver, so the page and the server agree
 * on what a role means before anything is sent to an agent.
 */
import type { MediaCapability } from "../media/index.ts";
import { ROUTER_ID } from "../agent-router/index.ts";
import { doctorRole } from "./roles/doctor.ts";
import { lensRole } from "./roles/lens.ts";
import { judgeRole } from "./roles/judge.ts";
import { listenerRole } from "./roles/listener.ts";
import { commitMessageRole } from "./roles/commit-message.ts";
import {
  ROLE_AVATAR_EMOJI_LIMIT,
  ROLE_DISPLAY_NAME_LIMIT,
  normalizeRoleAvatar,
  normalizeRoleDisplayName,
  type AgentRoleAvatar,
} from "./avatar.ts";

export {
  AGENT_ROLE_AVATAR_COLORS,
  ROLE_AVATAR_FILE,
  ROLE_AVATAR_ICON,
  normalizeRoleAvatar,
  normalizeRoleDisplayName,
  roleAvatarUrl,
  roleDisplayName,
  type AgentRoleAvatar,
  type AgentRoleAvatarColor,
} from "./avatar.ts";

export type AgentRoleKind = "chat" | "service";

/** The values chosen for an agent's controls, by control id (`provider`, `model`, `thinking`, …). */
export type AgentRoleSelection = Record<string, string>;

export type AgentRolePermissionMode = "default" | "auto" | "bypassPermissions";

/**
 * Where a media role takes its model from: media models of one capability, not the chat.
 * The chosen value lives in `selection.provider` as `providerId:model`.
 */
export interface AgentRoleMediaSource {
  capability: MediaCapability;
}

export interface AgentRole {
  /** Stable id; the built-in service ids are reserved. */
  id: string;
  name: string;
  /** Persona / display name shown in chat headers, tabs and messages; falls back to `name`. */
  displayName?: string;
  /** Visual avatar of the role: emoji, icon with color, or uploaded image filename. */
  avatar?: AgentRoleAvatar;
  description?: string;
  kind: AgentRoleKind;
  /** Backend id; every service role runs on the built-in Projector backend. */
  agent: string;
  /** Optional reusable router id that selects the execution backend and model per task. */
  routerId?: string;
  selection: AgentRoleSelection;
  /**
   * A media role: its model comes from media models with this capability, and its prompt is
   * context for the call (`Listener` sends it to speech recognition as a hint), not instructions.
   */
  media?: AgentRoleMediaSource;
  permissionMode?: AgentRolePermissionMode;
  /** The default for background jobs: work in an isolated copy of the project. */
  isolate?: boolean;
  /** Extra instructions appended after the agent's own system prompt for this role. */
  prompt?: string;
  /** The prompt is a context template with `{system}`, `{widgets}` and similar placeholders. */
  template?: boolean;
  /** Skill and command names the role may use: omitted means all, `[]` means none. */
  skills?: string[];
  /** MCP server names the role may connect to: omitted means all, `[]` means none. */
  mcp?: string[];
  /** Defined by the code, not by the user: it can be configured but not deleted. */
  builtin?: boolean;
}

/** A role captured when a chat starts: later edits of the role do not change that chat. */
export interface AgentRoleSnapshot {
  roleId: string;
  name: string;
  /** Persistent bot whose Home Chat uses this snapshot. */
  botId?: string;
  displayName?: string;
  avatar?: AgentRoleAvatar;
  /** Reusable router id bound to this role when the chat started. */
  routerId?: string;
  selection: AgentRoleSelection;
  permissionMode?: AgentRolePermissionMode;
  prompt?: string;
  template?: boolean;
  skills?: string[];
  mcp?: string[];
}

/** A role as the settings show it: whether its model comes from the chat. */
export interface AgentRoleView extends AgentRole {
  /** Listener recognition language. Omitted for automatic detection. */
  language?: string;
  /** Uses the chat, active provider or first compatible media model. */
  inherited: boolean;
}

/** Project roles read from `.projector/roles.json`; they are inert until the file is trusted. */
export interface AgentProjectRoleState {
  projectId: string;
  /** Real folder of the project, the key of the trust decision. */
  path: string;
  file: string;
  exists: boolean;
  trusted: boolean;
  hash?: string;
  roles: AgentRoleView[];
  /** Why the file could not be read or is unsafe; roles stay empty. */
  problem?: string;
}

export const SERVICE_AGENT = "projector";

export { COMMIT_MESSAGE_ROLE, DEFAULT_COMMIT_MESSAGE_PROMPT } from "./roles/commit-message.ts";

const serviceRoles = [doctorRole, lensRole, judgeRole, listenerRole, commitMessageRole];

export type ServiceRoleId = (typeof serviceRoles)[number]["id"];

export const SERVICE_ROLE_IDS: readonly ServiceRoleId[] = serviceRoles.map((role) => role.id);

/** The roles Projector runs with no tools and one model call. */
export const BUILTIN_SERVICE_ROLES: readonly AgentRole[] = serviceRoles.map((role) => ({
  ...role,
  kind: "service",
  agent: SERVICE_AGENT,
  selection: {},
  builtin: true,
}));

export function isServiceRoleId(value: unknown): value is ServiceRoleId {
  return typeof value === "string" && SERVICE_ROLE_IDS.includes(value as ServiceRoleId);
}

export function isBuiltinServiceRole(value: string): boolean {
  return isServiceRoleId(value);
}

export const ROLE_ID = /^[a-z][a-z0-9-]{1,39}$/;
export const ROLE_LIMITS = {
  name: 80,
  displayName: ROLE_DISPLAY_NAME_LIMIT,
  avatarEmoji: ROLE_AVATAR_EMOJI_LIMIT,
  description: 400,
  agent: 40,
  selection: 24,
  key: 100,
  value: 300,
  prompt: 8_000,
  resources: 40,
  resource: 80,
} as const;

/**
 * What a templated role prompt may insert. `system` is the agent's base system prompt (Projector
 * builds it; external agents keep their own), `features` and `widgets` are the enabled abilities,
 * `project` and `memory` are the project folder, instructions and notes, `skills` and `mcp` are the
 * role's resources, `role` is the role title and `summary` is the compacted chat history.
 */
export type AgentRoleTemplateVariable =
  | "system"
  | "features"
  | "widgets"
  | "project"
  | "memory"
  | "skills"
  | "mcp"
  | "role"
  | "summary";

export const ROLE_TEMPLATE_VARIABLES: readonly AgentRoleTemplateVariable[] = [
  "system",
  "features",
  "widgets",
  "project",
  "memory",
  "skills",
  "mcp",
  "role",
  "summary",
];

/** The texts a template can insert; a missing key leaves its placeholder untouched. */
export type AgentRoleTemplateValues = Partial<Record<AgentRoleTemplateVariable, string>>;

const ROLE_TEMPLATE_PATTERN = new RegExp(`\\{(${ROLE_TEMPLATE_VARIABLES.join("|")})\\}`, "g");

/** Replaces the known placeholders and keeps anything else, including `{custom}`, as written. */
export function renderRoleTemplate(template: string, values: AgentRoleTemplateValues): string {
  return template.replace(ROLE_TEMPLATE_PATTERN, (placeholder, name: AgentRoleTemplateVariable) => {
    const value = values[name];
    return value === undefined ? placeholder : value;
  });
}

/** Skill, command and MCP server names: ordered, unique and bounded. `[]` is a real choice. */
export function normalizeRoleResources(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const names: string[] = [];
  for (const item of value.slice(0, ROLE_LIMITS.resources)) {
    if (typeof item !== "string") continue;
    const name = item.trim();
    if (!name || name.length > ROLE_LIMITS.resource || names.includes(name)) continue;
    names.push(name);
  }
  return names;
}

/** The role's own instructions; an empty prompt means the role adds none. */
export function normalizeRolePrompt(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const prompt = value.trim().slice(0, ROLE_LIMITS.prompt);
  return prompt ? prompt : undefined;
}

/**
 * Keeps only the entries a control can use. A damaged settings file must not make the whole role
 * unreadable: an unknown value is dropped and the control keeps its default.
 */
export function normalizeRoleSelection(value: unknown): AgentRoleSelection {
  const selection: AgentRoleSelection = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return selection;
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(
    0,
    ROLE_LIMITS.selection,
  )) {
    if (typeof item !== "string") continue;
    const cleanKey = key.trim();
    const clean = item.trim();
    if (!cleanKey || cleanKey.length > ROLE_LIMITS.key || !clean) continue;
    if (clean.length > ROLE_LIMITS.value) continue;
    selection[cleanKey] = clean;
  }
  return selection;
}

/** Validates a role from a file or an API request; anything ambiguous is rejected, not guessed. */
export function normalizeAgentRole(value: unknown): AgentRole | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" ? row.id.trim() : "";
  if (!ROLE_ID.test(id)) return undefined;
  const name = typeof row.name === "string" ? row.name.trim().slice(0, ROLE_LIMITS.name) : "";
  if (!name) return undefined;
  const kind = row.kind === "chat" || row.kind === "service" ? row.kind : undefined;
  if (!kind) return undefined;
  const agent = typeof row.agent === "string" ? row.agent.trim().slice(0, ROLE_LIMITS.agent) : "";
  if (!agent) return undefined;
  if (kind === "service" && agent !== SERVICE_AGENT) return undefined;
  const permissionMode =
    kind === "chat" &&
    (row.permissionMode === "default" ||
      row.permissionMode === "auto" ||
      row.permissionMode === "bypassPermissions")
      ? row.permissionMode
      : undefined;
  const displayName = kind === "chat" ? normalizeRoleDisplayName(row.displayName) : undefined;
  const avatar = kind === "chat" ? normalizeRoleAvatar(row.avatar) : undefined;
  const description =
    typeof row.description === "string"
      ? row.description.trim().slice(0, ROLE_LIMITS.description)
      : "";
  const prompt = normalizeRolePrompt(row.prompt);
  const skills = normalizeRoleResources(row.skills);
  const mcp = normalizeRoleResources(row.mcp);
  const rawRouterId = typeof row.routerId === "string" ? row.routerId.trim() : "";
  if (row.routerId !== undefined && rawRouterId !== "" && !ROUTER_ID.test(rawRouterId))
    return undefined;
  const routerId =
    rawRouterId && (kind === "chat" || !serviceRoleMedia(id)) ? rawRouterId : undefined;
  if (rawRouterId && !routerId) return undefined;
  return {
    id,
    name,
    ...(displayName ? { displayName } : {}),
    ...(avatar ? { avatar } : {}),
    kind,
    agent,
    ...(routerId ? { routerId } : {}),
    selection: normalizeRoleSelection(row.selection),
    ...(description ? { description } : {}),
    ...(permissionMode ? { permissionMode } : {}),
    ...(row.isolate === true ? { isolate: true } : {}),
    ...(prompt ? { prompt } : {}),
    ...(kind === "chat" && row.template === true ? { template: true } : {}),
    ...(skills !== undefined ? { skills } : {}),
    ...(mcp !== undefined ? { mcp } : {}),
  };
}

/** The settings a call should use: the role's own values over the chat's fallback. */
export function resolveRoleSelection(
  role: Pick<AgentRole, "selection"> | undefined,
  fallback?: AgentRoleSelection,
): AgentRoleSelection {
  return { ...fallback, ...role?.selection };
}

/** A service role follows the chat when it names neither a router nor a Projector provider. */
export function serviceRoleInheritsModel(role: Pick<AgentRole, "selection" | "routerId">): boolean {
  return !role.routerId && !role.selection.provider;
}

/** The media capability of a built-in role; absent for roles that call a chat model. */
export function serviceRoleMedia(id: string): AgentRoleMediaSource | undefined {
  return BUILTIN_SERVICE_ROLES.find((role) => role.id === id)?.media;
}

/** The longest context a media role sends with a call; recognition hints are short on purpose. */
export const MEDIA_ROLE_CONTEXT_LIMIT = 1_000;

/**
 * The media model chosen for a role: `selection.provider` keeps `providerId:model`, the same shape
 * chat roles use, so the settings, the store and the API need one key instead of two.
 */
export function mediaModelSelection(
  selection: AgentRoleSelection,
): { providerId: string; model: string } | undefined {
  const value = selection.provider?.trim() ?? "";
  const at = value.indexOf(":");
  if (at <= 0 || at >= value.length - 1) return undefined;
  const providerId = value.slice(0, at).trim();
  const model = value.slice(at + 1).trim();
  return providerId && model ? { providerId, model } : undefined;
}

/** The `selection.provider` value of one media model. */
export function mediaModelSelectionValue(providerId: string, model: string): string {
  return `${providerId.trim()}:${model.trim()}`;
}

/** The values a chat keeps from its role; the role id and name stay readable after deletion. */
export function snapshotOfRole(role: AgentRole): AgentRoleSnapshot {
  return {
    roleId: role.id,
    name: role.name,
    ...(role.displayName ? { displayName: role.displayName } : {}),
    ...(role.avatar ? { avatar: { ...role.avatar } } : {}),
    ...(role.routerId ? { routerId: role.routerId } : {}),
    selection: { ...role.selection },
    ...(role.permissionMode ? { permissionMode: role.permissionMode } : {}),
    ...(role.prompt ? { prompt: role.prompt } : {}),
    ...(role.template ? { template: true } : {}),
    ...(role.skills !== undefined ? { skills: [...role.skills] } : {}),
    ...(role.mcp !== undefined ? { mcp: [...role.mcp] } : {}),
  };
}

/** Validates a snapshot from history or a tab; a damaged one is ignored instead of guessed. */
export function normalizeRoleSnapshot(value: unknown): AgentRoleSnapshot | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const roleId = typeof row.roleId === "string" ? row.roleId.trim() : "";
  if (!ROLE_ID.test(roleId)) return undefined;
  const name = typeof row.name === "string" ? row.name.trim().slice(0, ROLE_LIMITS.name) : "";
  if (!name) return undefined;
  const displayName = normalizeRoleDisplayName(row.displayName);
  const avatar = normalizeRoleAvatar(row.avatar);
  const permissionMode =
    row.permissionMode === "default" ||
    row.permissionMode === "auto" ||
    row.permissionMode === "bypassPermissions"
      ? row.permissionMode
      : undefined;
  const prompt = normalizeRolePrompt(row.prompt);
  const skills = normalizeRoleResources(row.skills);
  const mcp = normalizeRoleResources(row.mcp);
  const rawRouterId = typeof row.routerId === "string" ? row.routerId.trim() : "";
  if (row.routerId !== undefined && rawRouterId !== "" && !ROUTER_ID.test(rawRouterId))
    return undefined;
  const routerId = rawRouterId || undefined;
  const botId = typeof row.botId === "string" ? row.botId.trim() : "";
  if (botId && !/^bot-[a-f0-9]{12}$/.test(botId)) return undefined;
  return {
    roleId,
    name,
    ...(botId ? { botId } : {}),
    ...(displayName ? { displayName } : {}),
    ...(avatar ? { avatar } : {}),
    ...(routerId ? { routerId } : {}),
    selection: normalizeRoleSelection(row.selection),
    ...(permissionMode ? { permissionMode } : {}),
    ...(prompt ? { prompt } : {}),
    ...(row.template === true ? { template: true } : {}),
    ...(skills !== undefined ? { skills } : {}),
    ...(mcp !== undefined ? { mcp } : {}),
  };
}
