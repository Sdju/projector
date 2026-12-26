import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import {
  BUILTIN_SERVICE_ROLES,
  COMMIT_MESSAGE_ROLE,
  MEDIA_ROLE_CONTEXT_LIMIT,
  SERVICE_AGENT,
  SERVICE_ROLE_IDS,
  isServiceRoleId,
  normalizeAgentRole,
  normalizeRolePrompt,
  normalizeRoleSelection,
  serviceRoleInheritsModel,
  serviceRoleMedia,
  type AgentRole,
  type AgentRoleSelection,
  type AgentRoleView,
  type ServiceRoleId,
} from "@ai-projector/core/modules/agent-role/index.ts";
import { ROUTER_ID } from "@ai-projector/core/modules/agent-router/index.ts";
import { createJsonStore, InvalidJsonDataError } from "../atomic-files/index.ts";
import { readHotState, setHotState } from "../hot-state/index.ts";
import { projectRoleState } from "./project.ts";
import { reorderByIds } from "./order.ts";

export type ServiceRouteResolver = (
  routerId: string | undefined,
  context: { message: string; roleId?: string; allowedBackends?: string[] },
) => Promise<{ backend: string; selection: Record<string, string> } | undefined>;

const SERVICE_ROUTE_RESOLVER_KEY = "projectorServiceRouteResolver";

/** Registers the router resolver used by service roles; wired by server app composition. */
export function configureServiceRouteResolver(resolver: ServiceRouteResolver): void {
  setHotState(SERVICE_ROUTE_RESOLVER_KEY, resolver);
}

/** The user's choices for the built-in service roles: `$XDG_DATA_HOME/projector/agent/roles.json`. */
export const rolesFile = () => join(dataDir(), "agent", "roles.json");

/** What the settings keep for a built-in role: its model or router, and optional prompt override. */
interface ServiceRoleOverride {
  routerId?: string;
  selection: AgentRoleSelection;
  prompt?: string;
  language?: string;
}

interface StoredRoles {
  version: 1;
  /** User-created chat roles. Service roles are defined by the code and stored as overrides. */
  roles: AgentRole[];
  builtins: Partial<Record<ServiceRoleId, ServiceRoleOverride>>;
}

export interface AgentRoleSettings {
  roles: AgentRoleView[];
  file: string;
  /** The role a create request just added, so the page can open its editor. */
  created?: AgentRoleView;
}

const empty = (): StoredRoles => ({ version: 1, roles: [], builtins: {} });

/** Reads only the fields this version understands; malformed JSON is left to `createJsonStore`. */
function stateOf(raw: unknown): StoredRoles {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new InvalidJsonDataError("Invalid roles file structure");
  const data = raw as { roles?: unknown; builtins?: unknown };
  const roles: AgentRole[] = [];
  if (Array.isArray(data?.roles))
    for (const item of data.roles) {
      const role = normalizeAgentRole(item);
      if (!role || role.kind !== "chat" || isServiceRoleId(role.id)) continue;
      if (roles.some((known) => known.id === role.id)) continue;
      roles.push(role);
    }
  const builtins: StoredRoles["builtins"] = {};
  if (data?.builtins && typeof data.builtins === "object" && !Array.isArray(data.builtins))
    for (const id of SERVICE_ROLE_IDS) {
      const row = (data.builtins as Record<string, unknown>)[id];
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const rawRouterId = (row as { routerId?: unknown }).routerId;
      const routerId =
        !serviceRoleMedia(id) &&
        typeof rawRouterId === "string" &&
        ROUTER_ID.test(rawRouterId.trim())
          ? rawRouterId.trim()
          : undefined;
      const selection = routerId
        ? {}
        : normalizeRoleSelection((row as { selection?: unknown }).selection);
      const prompt = normalizeServicePrompt(id, (row as { prompt?: unknown }).prompt);
      const language = normalizeLanguage(id, (row as { language?: unknown }).language);
      if (routerId || Object.keys(selection).length || prompt || language)
        builtins[id] = {
          ...(routerId ? { routerId } : {}),
          selection,
          ...(prompt ? { prompt } : {}),
          ...(language ? { language } : {}),
        };
    }
  return { version: 1, roles, builtins };
}

function normalizeLanguage(id: ServiceRoleId, value: unknown): string | undefined {
  if (id !== "listener" || typeof value !== "string") return undefined;
  const code = value.trim().toLowerCase();
  return /^[a-z]{2}$/.test(code) ? code : undefined;
}

function normalizeServicePrompt(id: ServiceRoleId, value: unknown): string | undefined {
  if (id === COMMIT_MESSAGE_ROLE) return normalizeRolePrompt(value);
  if (serviceRoleMedia(id)) return normalizeRolePrompt(value)?.slice(0, MEDIA_ROLE_CONTEXT_LIMIT);
  return undefined;
}

const store = createJsonStore<StoredRoles>({ file: rolesFile, empty, parse: stateOf });

function serviceRoleView(role: AgentRole, stored?: ServiceRoleOverride): AgentRoleView {
  const selection = stored?.selection ?? {};
  const routerId = stored?.routerId;
  return {
    ...role,
    ...(routerId ? { routerId } : {}),
    selection,
    ...(stored?.language ? { language: stored.language } : {}),
    ...(stored?.prompt ? { prompt: stored.prompt } : {}),
    inherited: serviceRoleInheritsModel({ selection, routerId }),
  };
}

function chatRoleView(role: AgentRole): AgentRoleView {
  return { ...role, inherited: false };
}

/** The built-in service roles and the user's chat roles, in one list for the settings. */
function settingsOf(state: StoredRoles): AgentRoleSettings {
  return {
    roles: [
      ...BUILTIN_SERVICE_ROLES.map((role) =>
        serviceRoleView(role, state.builtins[role.id as ServiceRoleId]),
      ),
      ...state.roles.map(chatRoleView),
    ],
    file: rolesFile(),
  };
}

export async function roleSettings(): Promise<AgentRoleSettings> {
  return settingsOf(await store.read());
}

/** Portable workflows can refer to a global chat role without embedding its local ID. */
export async function globalChatRoleByName(name: string): Promise<AgentRoleView> {
  const matches = (await store.read()).roles.filter((role) => role.name === name);
  if (matches.length !== 1)
    throw new Error(
      matches.length
        ? `Несколько глобальных ролей с именем «${name}»`
        : `Создайте глобальную роль чата «${name}» в настройках агентов`,
    );
  return chatRoleView(matches[0]!);
}

/** One role by id, including resolved settings for built-in service roles. */
export async function readAgentRole(
  id: string,
  projectId?: string,
): Promise<AgentRoleView | undefined> {
  if (projectId) {
    const project = await projectRoleState(projectId);
    const projectRole = project.roles.find((role) => role.id === id);
    // A project role with this id shadows the global one even when the file is not trusted.
    if (projectRole) return project.trusted ? projectRole : undefined;
  }
  const state = await store.read();
  if (isServiceRoleId(id)) {
    const role = BUILTIN_SERVICE_ROLES.find((item) => item.id === id);
    return role ? serviceRoleView(role, state.builtins[id]) : undefined;
  }
  const role = state.roles.find((item) => item.id === id);
  return role ? chatRoleView(role) : undefined;
}

/**
 * Stores a service role's model and supported prompt override. An omitted commit prompt keeps the
 * existing override so a model-only update does not reset the generator's instructions.
 */
export async function saveServiceRole(
  id: string,
  value: unknown,
  prompt?: unknown,
  language?: unknown,
  routerId?: unknown,
): Promise<AgentRoleSettings> {
  if (!isServiceRoleId(id)) throw new Error(`Неизвестная служебная роль: ${id}`);
  const rawRouterId = typeof routerId === "string" ? routerId.trim() : "";
  if (routerId !== undefined && routerId !== null && typeof routerId !== "string")
    throw new Error("Некорректный идентификатор роутера");
  if (rawRouterId && serviceRoleMedia(id)) throw new Error("Медиа-роль не поддерживает роутер");
  if (rawRouterId && !ROUTER_ID.test(rawRouterId))
    throw new Error("Некорректный идентификатор роутера");
  const nextRouterId = rawRouterId || undefined;
  const selection = nextRouterId ? {} : normalizeRoleSelection(value);
  const code = normalizeLanguage(id, language);
  if (language !== undefined && language !== "" && !code)
    throw new Error("Для Listener укажите двухбуквенный код языка или пустую строку");
  const state = await store.update((current) => {
    const nextPrompt =
      id === COMMIT_MESSAGE_ROLE && prompt === undefined
        ? current.builtins[id]?.prompt
        : normalizeServicePrompt(id, prompt);
    const nextLanguage = language === undefined ? current.builtins[id]?.language : code;
    if (nextRouterId || Object.keys(selection).length || nextPrompt || nextLanguage)
      current.builtins[id] = {
        ...(nextRouterId ? { routerId: nextRouterId } : {}),
        selection,
        ...(nextPrompt ? { prompt: nextPrompt } : {}),
        ...(nextLanguage ? { language: nextLanguage } : {}),
      };
    else delete current.builtins[id];
  });
  return settingsOf(state);
}

/** Clears the service role's model, prompt and language overrides. */
export async function resetServiceRole(id: string): Promise<AgentRoleSettings> {
  if (!isServiceRoleId(id)) throw new Error(`Неизвестная служебная роль: ${id}`);
  const state = await store.update((current) => {
    delete current.builtins[id];
  });
  return settingsOf(state);
}

/** Generates a stable id for a role created in the settings. */
function newRoleId(existing: readonly AgentRole[]): string {
  for (;;) {
    const id = `role-${randomBytes(4).toString("hex")}`;
    if (!isServiceRoleId(id) && !existing.some((role) => role.id === id)) return id;
  }
}

/** Creates a chat role; service roles are never user-created. */
export async function createChatRole(value: unknown): Promise<AgentRoleSettings> {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  let createdId = "";
  const state = await store.update((current) => {
    const id = newRoleId(current.roles);
    const role = normalizeAgentRole({ ...(input as object), id, kind: "chat" });
    if (!role || role.kind !== "chat" || isServiceRoleId(role.id))
      throw new Error("Некорректная роль: укажите название и агента");
    createdId = role.id;
    current.roles = [...current.roles, role];
  });
  const created = state.roles.find((role) => role.id === createdId);
  return { ...settingsOf(state), ...(created ? { created: chatRoleView(created) } : {}) };
}

/** Replaces an existing chat role; the id is part of the address and cannot be changed here. */
export async function saveChatRole(id: string, value: unknown): Promise<AgentRoleSettings> {
  if (isServiceRoleId(id)) throw new Error("Служебная роль настраивается отдельно");
  const state = await store.update((current) => {
    const index = current.roles.findIndex((role) => role.id === id);
    if (index < 0) throw new Error(`Неизвестная роль: ${id}`);
    const role = normalizeAgentRole({ ...(value as object), id, kind: "chat" });
    if (!role || role.kind !== "chat")
      throw new Error("Некорректная роль: укажите название и агента");
    current.roles = current.roles.map((item) => (item.id === id ? role : item));
  });
  return settingsOf(state);
}

/** Puts chat roles in the given order; unknown and service ids are ignored. */
export async function reorderChatRoles(ids: readonly string[]): Promise<AgentRoleSettings> {
  const state = await store.update((current, ctx) => {
    const next = reorderByIds(current.roles, ids, (role) => role.id);
    if (next.some((role, index) => role.id !== current.roles[index]?.id)) current.roles = next;
    else ctx.skipWrite();
  });
  return settingsOf(state);
}

/** Deletes a chat role; chats that already started keep their saved snapshot. */
export async function deleteChatRole(id: string): Promise<AgentRoleSettings> {
  if (isServiceRoleId(id)) throw new Error("Служебную роль нельзя удалить");
  const state = await store.update((current) => {
    if (!current.roles.some((role) => role.id === id)) throw new Error(`Неизвестная роль: ${id}`);
    current.roles = current.roles.filter((role) => role.id !== id);
  });
  return settingsOf(state);
}

/** The model the service call should use: the role's router or provider over the chat's fallback. */
export async function serviceRoleSelection(
  id: ServiceRoleId,
  fallback?: AgentRoleSelection,
): Promise<AgentRoleSelection> {
  const state = await store.read();
  const stored = state.builtins[id];
  if (stored?.routerId) {
    const resolveRoute = readHotState<ServiceRouteResolver>(SERVICE_ROUTE_RESOLVER_KEY);
    if (resolveRoute) {
      const routed = await resolveRoute(stored.routerId, {
        message: "",
        roleId: id,
        allowedBackends: [SERVICE_AGENT],
      });
      if (routed) return { ...fallback, ...routed.selection };
    }
  }
  return { ...fallback, ...stored?.selection };
}

/** The context a media role sends with its call; undefined for roles without one. */
export async function serviceRolePrompt(id: ServiceRoleId): Promise<string | undefined> {
  const state = await store.read();
  return state.builtins[id]?.prompt;
}
