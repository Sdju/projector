import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import {
  normalizeAgentRouter,
  type AgentRouter,
} from "@ai-projector/core/modules/agent-router/index.ts";
import { normalizeForcedQuotaScopes } from "@ai-projector/core/modules/usage-analytics/index.ts";
import { createJsonStore, InvalidJsonDataError } from "../atomic-files/index.ts";
import { NotFoundError } from "../http/index.ts";

interface StoredRouters {
  version: 1;
  archived?: unknown[];
  routers: AgentRouter[];
  forcedScopes?: string[];
}

export interface AgentRouterSettings {
  routers: AgentRouter[];
  file: string;
  created?: AgentRouter;
  forcedScopes?: string[];
}

export const routersFile = () => join(dataDir(), "agent", "routers.json");

function empty(): StoredRouters {
  return { version: 1, routers: [] };
}

function stateOf(value: unknown): StoredRouters {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new InvalidJsonDataError("Invalid routers file structure");
  const raw = value as {
    routers?: unknown;
    builtinAuto?: unknown;
    archived?: unknown[];
    forcedScopes?: unknown;
  };
  const routers: AgentRouter[] = [];
  const archived = Array.isArray(raw.archived) ? [...raw.archived] : [];
  if (raw.builtinAuto) archived.push(raw.builtinAuto);
  for (const item of Array.isArray(raw.routers) ? raw.routers : []) {
    const current = normalizeAgentRouter(item);
    const legacy = item && ["smart", "priority", "quota", "cheapest"].includes(item.strategy);
    const simple = legacy && !item.autoDiscover && !item.options?.length && !item.rules?.length;
    const router =
      current ??
      (simple
        ? normalizeAgentRouter({
            ...item,
            options: undefined,
            rules: undefined,
            strategy:
              item.strategy === "priority"
                ? "ordered"
                : item.strategy === "quota"
                  ? "pace"
                  : "cascade",
          })
        : undefined);
    if (!current) archived.push(item);
    if (router && !routers.some((r) => r.id === router.id)) routers.push(router);
  }
  const forcedScopes = normalizeForcedQuotaScopes(raw.forcedScopes);
  return {
    version: 1,
    routers,
    ...(archived.length ? { archived } : {}),
    ...(forcedScopes.length ? { forcedScopes } : {}),
  };
}

const store = createJsonStore<StoredRouters>({ file: routersFile, empty, parse: stateOf });

function newRouterId(existing: readonly AgentRouter[]): string {
  for (;;) {
    const id = `router-${randomBytes(4).toString("hex")}`;
    if (!existing.some((router) => router.id === id)) return id;
  }
}

function settingsOf(state: StoredRouters, created?: AgentRouter): AgentRouterSettings {
  return {
    routers: state.routers,
    file: routersFile(),
    ...(created ? { created } : {}),
    ...(state.forcedScopes?.length ? { forcedScopes: state.forcedScopes } : {}),
  };
}

export async function routerSettings(): Promise<AgentRouterSettings> {
  return settingsOf(await store.read());
}

export async function readForcedQuotaScopes(): Promise<string[]> {
  const state = await store.read();
  return state.forcedScopes ?? [];
}

export async function saveForcedQuotaScopes(value: unknown): Promise<string[]> {
  const forcedScopes = normalizeForcedQuotaScopes(value);
  await store.update((state) => {
    if (forcedScopes.length) state.forcedScopes = forcedScopes;
    else delete state.forcedScopes;
  });
  return forcedScopes;
}

export async function readAgentRouter(id: string): Promise<AgentRouter | undefined> {
  const clean = id.trim();
  if (!clean) return undefined;
  const state = await store.read();

  return state.routers.find((router) => router.id === clean);
}

export async function createAgentRouter(value: unknown): Promise<AgentRouterSettings> {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  let createdId = "";
  const state = await store.update((current) => {
    const id = newRouterId(current.routers);
    const router = normalizeAgentRouter({ ...(input as object), id });
    if (!router) {
      throw new Error(
        "Некорректный роутер: укажите название, стратегию и хотя бы одного исполнителя",
      );
    }
    current.routers = [...current.routers, router];
    createdId = router.id;
  });
  return settingsOf(
    state,
    state.routers.find((item) => item.id === createdId),
  );
}

export async function saveAgentRouter(id: string, value: unknown): Promise<AgentRouterSettings> {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const state = await store.update((current) => {
    const index = current.routers.findIndex((router) => router.id === id);
    if (index < 0) throw new NotFoundError(`Неизвестный роутер: ${id}`);
    const router = normalizeAgentRouter({ ...(input as object), id });
    if (!router) {
      throw new Error(
        "Некорректный роутер: проверьте кандидатов (уникальные id, провайдер в формате id:модель)",
      );
    }
    current.routers = current.routers.map((item) => (item.id === id ? router : item));
  });
  return settingsOf(state);
}

export async function deleteAgentRouter(id: string): Promise<AgentRouterSettings> {
  const state = await store.update((current) => {
    if (!current.routers.some((router) => router.id === id)) {
      throw new NotFoundError(`Неизвестный роутер: ${id}`);
    }
    current.routers = current.routers.filter((router) => router.id !== id);
  });
  return settingsOf(state);
}
