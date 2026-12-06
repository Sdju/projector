import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import {
  BUILTIN_AUTO_ROUTER_ID,
  copyAgentRouter,
  DEFAULT_AUTO_ROUTER,
  isBuiltinRouterId,
  normalizeAgentRouter,
  type AgentRouter,
} from "@ai-projector/core/modules/agent-router/index.ts";
import { setAsideBroken, withFileLock, writeFileAtomic } from "../atomic-files/index.ts";

interface StoredRouters {
  version: 1;
  builtinAuto?: AgentRouter;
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
  const raw = JSON.parse(text) as { routers?: unknown; builtinAuto?: unknown };
  const routers: AgentRouter[] = [];
  if (Array.isArray(raw?.routers)) {
    for (const item of raw.routers) {
      const router = normalizeAgentRouter(item);
      if (
        router &&
        !isBuiltinRouterId(router.id) &&
        !routers.some((known) => known.id === router.id)
      ) {
        routers.push(router);
      }
    }
  }
  const builtinAuto = raw?.builtinAuto
    ? normalizeAgentRouter({ ...(raw.builtinAuto as object), id: BUILTIN_AUTO_ROUTER_ID })
    : undefined;
  return {
    version: 1,
    ...(builtinAuto ? { builtinAuto: { ...builtinAuto, builtin: true } } : {}),
    routers,
  };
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

function autoRouterOf(state: StoredRouters): AgentRouter {
  return copyAgentRouter(state.builtinAuto ?? DEFAULT_AUTO_ROUTER);
}

function newRouterId(existing: readonly AgentRouter[]): string {
  for (;;) {
    const id = `router-${randomBytes(4).toString("hex")}`;
    if (!isBuiltinRouterId(id) && !existing.some((router) => router.id === id)) return id;
  }
}

export async function routerSettings(): Promise<AgentRouterSettings> {
  const state = await readState();
  return {
    routers: [autoRouterOf(state), ...state.routers],
    file: routersFile(),
  };
}

export async function readAgentRouter(id: string): Promise<AgentRouter | undefined> {
  const clean = id.trim();
  if (!clean) return undefined;
  const state = await readState();
  if (isBuiltinRouterId(clean)) return autoRouterOf(state);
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
        "Некорректный роутер: укажите название, стратегию и хотя бы одного валидного кандидата или вариант",
      );
    }
    state.routers = [...state.routers, router];
    await writeState(state);
    return {
      routers: [autoRouterOf(state), ...state.routers],
      file: routersFile(),
      created: router,
    };
  });
}

export async function saveAgentRouter(id: string, value: unknown): Promise<AgentRouterSettings> {
  return withFileLock(routersFile(), async () => {
    const state = await readState();
    const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    if (isBuiltinRouterId(id)) {
      const router = normalizeAgentRouter({
        ...(input as object),
        id: BUILTIN_AUTO_ROUTER_ID,
      });
      if (!router) {
        throw new Error(
          "Некорректные настройки встроенного роутера: проверьте варианты и кандидатов",
        );
      }
      state.builtinAuto = { ...router, builtin: true };
      await writeState(state);
      return {
        routers: [autoRouterOf(state), ...state.routers],
        file: routersFile(),
      };
    }
    const index = state.routers.findIndex((router) => router.id === id);
    if (index < 0) throw new Error(`Неизвестный роутер: ${id}`);
    const router = normalizeAgentRouter({ ...(input as object), id });
    if (!router) {
      throw new Error(
        "Некорректный роутер: проверьте кандидатов (уникальные id, провайдер в формате id:модель) и правила",
      );
    }
    state.routers = state.routers.map((item) => (item.id === id ? router : item));
    await writeState(state);
    return {
      routers: [autoRouterOf(state), ...state.routers],
      file: routersFile(),
    };
  });
}

export async function resetBuiltinRouter(id: string): Promise<AgentRouterSettings> {
  if (!isBuiltinRouterId(id)) throw new Error(`Роутер «${id}» не является встроенным`);
  return withFileLock(routersFile(), async () => {
    const state = await readState();
    delete state.builtinAuto;
    await writeState(state);
    return {
      routers: [autoRouterOf(state), ...state.routers],
      file: routersFile(),
    };
  });
}

export async function deleteAgentRouter(id: string): Promise<AgentRouterSettings> {
  if (isBuiltinRouterId(id))
    throw new Error("Встроенный роутер нельзя удалить — его можно сбросить");
  return withFileLock(routersFile(), async () => {
    const state = await readState();
    if (!state.routers.some((router) => router.id === id)) {
      throw new Error(`Неизвестный роутер: ${id}`);
    }
    state.routers = state.routers.filter((router) => router.id !== id);
    await writeState(state);
    return {
      routers: [autoRouterOf(state), ...state.routers],
      file: routersFile(),
    };
  });
}
