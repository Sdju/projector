import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import {
  normalizeAgentRouter,
  type AgentRouter,
} from "@ai-projector/core/modules/agent-router/index.ts";
import { setAsideBroken, withFileLock, writeFileAtomic } from "../atomic-files/index.ts";

interface StoredRouters {
  version: 1;
  archived?: unknown[];
  routers: AgentRouter[];
}

export interface AgentRouterSettings {
  routers: AgentRouter[];
  file: string;
  created?: AgentRouter;
}

export const routersFile = () => join(dataDir(), "agent", "routers.json");

function empty(): StoredRouters {
  return { version: 1, routers: [] };
}

function stateOf(text: string): StoredRouters {
  const raw = JSON.parse(text) as {
    routers?: unknown;
    builtinAuto?: unknown;
    archived?: unknown[];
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
  return { version: 1, routers, ...(archived.length ? { archived } : {}) };
}

async function readState(): Promise<StoredRouters> {
  try {
    return stateOf(await readFile(routersFile(), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") await setAsideBroken(routersFile());
    return empty();
  }
}

async function writeState(state: StoredRouters): Promise<void> {
  await writeFileAtomic(routersFile(), `${JSON.stringify(state, null, 2)}\n`);
}

function newRouterId(existing: readonly AgentRouter[]): string {
  for (;;) {
    const id = `router-${randomBytes(4).toString("hex")}`;
    if (!existing.some((router) => router.id === id)) return id;
  }
}

export async function routerSettings(): Promise<AgentRouterSettings> {
  const state = await readState();
  return {
    routers: state.routers,
    file: routersFile(),
  };
}

export async function readAgentRouter(id: string): Promise<AgentRouter | undefined> {
  const clean = id.trim();
  if (!clean) return undefined;
  const state = await readState();

  return state.routers.find((router) => router.id === clean);
}

export async function createAgentRouter(value: unknown): Promise<AgentRouterSettings> {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return withFileLock(routersFile(), async () => {
    const state = await readState();
    const id = newRouterId(state.routers);
    const router = normalizeAgentRouter({ ...(input as object), id });
    if (!router) {
      throw new Error(
        "Некорректный роутер: укажите название, стратегию и хотя бы одного исполнителя",
      );
    }
    state.routers = [...state.routers, router];
    await writeState(state);
    return {
      routers: state.routers,
      file: routersFile(),
      created: router,
    };
  });
}

export async function saveAgentRouter(id: string, value: unknown): Promise<AgentRouterSettings> {
  return withFileLock(routersFile(), async () => {
    const state = await readState();
    const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const index = state.routers.findIndex((router) => router.id === id);
    if (index < 0) throw new Error(`Неизвестный роутер: ${id}`);
    const router = normalizeAgentRouter({ ...(input as object), id });
    if (!router) {
      throw new Error(
        "Некорректный роутер: проверьте кандидатов (уникальные id, провайдер в формате id:модель)",
      );
    }
    state.routers = state.routers.map((item) => (item.id === id ? router : item));
    await writeState(state);
    return {
      routers: state.routers,
      file: routersFile(),
    };
  });
}

export async function deleteAgentRouter(id: string): Promise<AgentRouterSettings> {
  return withFileLock(routersFile(), async () => {
    const state = await readState();
    if (!state.routers.some((router) => router.id === id)) {
      throw new Error(`Неизвестный роутер: ${id}`);
    }
    state.routers = state.routers.filter((router) => router.id !== id);
    await writeState(state);
    return {
      routers: state.routers,
      file: routersFile(),
    };
  });
}
