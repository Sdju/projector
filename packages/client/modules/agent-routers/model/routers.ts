import { computed, reactive, ref, useId } from "vue";
import type { AgentRouter } from "@ai-projector/core/modules/agent-router/index.ts";
import { clientAgents, hasGlobalControls } from "../../agents-integration/catalog/index.ts";
import { useCommandScope } from "../../../common/utilities/commands.ts";
import {
  createAgentRouterApi,
  previewAgentRouterApi,
  readAgentRouters,
  removeAgentRouterApi,
  writeAgentRouterApi,
  type AgentRouterSettingsData,
} from "../api/routers.ts";

import {
  firstProjectId,
  readControls,
  type RoleControl as RouterControl,
} from "../../agent-selection/index.ts";
export type {
  RoleControl as RouterControl,
  RoleControlOption as RouterControlOption,
} from "../../agent-selection/index.ts";
const state = reactive({
  data: { routers: [], file: "" } as AgentRouterSettingsData,
  loaded: false,
  error: "",
});

const controlsByAgent = new Map<string, RouterControl[]>();
let loading: Promise<AgentRouterSettingsData> | undefined;

function settingsOf(data: AgentRouterSettingsData): AgentRouterSettingsData {
  return {
    routers: Array.isArray(data?.routers) ? data.routers : [],
    file: typeof data?.file === "string" ? data.file : "",
    ...(data?.created ? { created: data.created } : {}),
  };
}

export async function loadAgentRouters(force = false): Promise<AgentRouterSettingsData> {
  if (state.loaded && !force) return state.data;
  if (loading) return loading;
  loading = readAgentRouters()
    .then((data) => {
      state.data = settingsOf(data);
      state.loaded = true;
      state.error = "";
      return state.data;
    })
    .catch((error) => {
      state.error = error instanceof Error ? error.message : "Ошибка роутеров";
      throw error;
    })
    .finally(() => {
      loading = undefined;
    });
  return loading;
}

export async function readAgentControlsForRouter(backend: string): Promise<RouterControl[]> {
  const cached = controlsByAgent.get(backend);
  if (cached) return cached;
  const list = await readControls(
    backend,
    hasGlobalControls(backend) ? "" : await firstProjectId(),
  );
  controlsByAgent.set(backend, list);
  return list;
}

export function useAgentRouters() {
  const busy = ref(false);
  const notice = ref("");
  const error = computed(() => state.error);
  const routers = computed(() => state.data.routers);
  const file = computed(() => state.data.file);
  const loaded = computed(() => state.loaded);
  const agents = computed(() =>
    clientAgents().map((agent) => ({
      backend: agent.backend,
      title: agent.title,
      builtin: agent.builtin,
    })),
  );

  async function reload(): Promise<AgentRouterSettingsData> {
    return loadAgentRouters(true);
  }

  async function create(router: Partial<AgentRouter>): Promise<AgentRouterSettingsData> {
    busy.value = true;
    notice.value = "";
    state.error = "";
    try {
      const next = settingsOf(await createAgentRouterApi(router));
      state.data = next;
      state.loaded = true;
      notice.value = `Создан роутер «${next.created?.name ?? router.name ?? ""}»`;
      return next;
    } catch (err) {
      state.error = err instanceof Error ? err.message : "Не удалось создать роутер";
      throw err;
    } finally {
      busy.value = false;
    }
  }

  async function save(id: string, router: Partial<AgentRouter>): Promise<AgentRouterSettingsData> {
    busy.value = true;
    notice.value = "";
    state.error = "";
    try {
      const next = settingsOf(await writeAgentRouterApi(id, router));
      state.data = next;
      state.loaded = true;
      notice.value = "Роутер сохранён";
      return next;
    } catch (err) {
      state.error = err instanceof Error ? err.message : "Не удалось сохранить роутер";
      throw err;
    } finally {
      busy.value = false;
    }
  }

  async function remove(id: string): Promise<AgentRouterSettingsData> {
    busy.value = true;
    notice.value = "";
    state.error = "";
    try {
      const next = settingsOf(await removeAgentRouterApi(id));
      state.data = next;
      state.loaded = true;
      notice.value = "Роутер удалён";
      return next;
    } catch (err) {
      state.error = err instanceof Error ? err.message : "Не удалось удалить роутер";
      throw err;
    } finally {
      busy.value = false;
    }
  }

  const commands = useCommandScope(`settings:agent-routers:${useId()}`, () => ({
    section: "agent-routers",
  }));
  const asRecord = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  commands.scope.registerCommand({
    id: "ide.agent.routers.list",
    palette: false,
    title: "Показать роутеры агентов",
    description:
      "Возвращает список настроенных роутеров (профилей автовыбора агентов и моделей), их стратегии и исполнителей.",
    run: async () => {
      const data = await loadAgentRouters(true);
      return { routers: data.routers, file: data.file };
    },
  });
  commands.scope.registerCommand({
    id: "ide.agent.routers.save",
    palette: false,
    title: "Сохранить роутер агентов",
    description:
      "Создаёт новый роутер (без id) или обновляет существующий (с id). Принимает name, description, strategy (pace|cascade|ordered|utility), unknownQuota (allow|skip), cooldownSeconds, candidates.",
    arguments: {
      id: "string: id существующего роутера; пропустите для создания (необязательно)",
      name: "string: название роутера",
      strategy: "string: pace | cascade | ordered | utility",
      candidates:
        "array: список кандидатов { id, backend, selection?, minRemainingPercent?, quotaModelId?, minBalance? }",
    },
    run: async (value) => {
      const args = asRecord(value);
      const id = typeof args.id === "string" ? args.id.trim() : "";
      const payload = {
        name: typeof args.name === "string" ? args.name : "",
        description: typeof args.description === "string" ? args.description : undefined,
        strategy: (typeof args.strategy === "string"
          ? args.strategy
          : "cascade") as AgentRouter["strategy"],
        unknownQuota: args.unknownQuota as AgentRouter["unknownQuota"],
        cooldownSeconds:
          typeof args.cooldownSeconds === "number" ? args.cooldownSeconds : undefined,
        candidates: Array.isArray(args.candidates)
          ? (args.candidates as AgentRouter["candidates"])
          : [],
      };
      return id ? save(id, payload) : create(payload);
    },
  });
  commands.scope.registerCommand({
    id: "ide.agent.routers.delete",
    palette: false,
    title: "Удалить роутер агентов",
    description: "Удаляет роутер по id.",
    arguments: { id: "string: id роутера" },
    run: async (value) => {
      const args = asRecord(value);
      return remove(typeof args.id === "string" ? args.id : "");
    },
  });
  commands.scope.registerCommand({
    id: "ide.agent.routers.preview",
    palette: false,
    title: "Проверить выбор роутера на задаче",
    description:
      "Выполняет dry-run роутера на тестовом тексте задачи и возвращает выбранного исполнителя, резервных исполнителей и причины выбора.",
    arguments: {
      id: "string: id роутера",
      message: "string: текст тестовой задачи",
      hasImages: "boolean: есть ли изображения (необязательно)",
      fileCount: "number: число прикреплённых файлов (необязательно)",
    },
    run: async (value) => {
      const args = asRecord(value);
      return previewAgentRouterApi({
        id: typeof args.id === "string" ? args.id : "",
        message: typeof args.message === "string" ? args.message : "",
        hasImages: args.hasImages === true,
        fileCount: typeof args.fileCount === "number" ? args.fileCount : 0,
      });
    },
  });

  return {
    routers,
    file,
    loaded,
    busy,
    notice,
    error,
    agents,
    load: loadAgentRouters,
    reload,
    create,
    save,
    remove,
    preview: previewAgentRouterApi,
    controlsFor: readAgentControlsForRouter,
  };
}
