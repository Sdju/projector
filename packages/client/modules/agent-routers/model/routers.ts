import { computed, reactive, ref, useId } from "vue";
import type { AgentRouter } from "@ai-projector/core/modules/agent-router/index.ts";
import { clientAgents } from "../../agents-integration/catalog/index.ts";
import { useCommandScope } from "../../../common/utilities/commands.ts";
import {
  createAgentRouterApi,
  previewAgentRouterApi,
  readAgentRouters,
  removeAgentRouterApi,
  resetAgentRouterApi,
  writeAgentRouterApi,
  type AgentRouterSettingsData,
} from "../api/routers.ts";

export interface RouterControlOption {
  value: string;
  name: string;
}

export interface RouterControl {
  id: string;
  name: string;
  current: string;
  options: RouterControlOption[];
}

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
  const response = await fetch(`/api/agent/controls?backend=${encodeURIComponent(backend)}`, {
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return [];
  const list = Array.isArray(data.controls) ? (data.controls as RouterControl[]) : [];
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

  async function reset(id: string): Promise<AgentRouterSettingsData> {
    busy.value = true;
    notice.value = "";
    state.error = "";
    try {
      const next = settingsOf(await resetAgentRouterApi(id));
      state.data = next;
      state.loaded = true;
      notice.value = "Встроенный роутер сброшен к умолчаниям";
      return next;
    } catch (err) {
      state.error = err instanceof Error ? err.message : "Не удалось сбросить роутер";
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
      "Возвращает список настроенных роутеров (профилей автовыбора агентов и моделей), их стратегии, кандидатов и правила.",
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
      "Создаёт новый роутер (без id) или обновляет существующий (с id). Принимает name, description, strategy (smart|priority|cheapest|quota), unknownQuota (allow|skip), cooldownSeconds, candidates и rules.",
    arguments: {
      id: "string: id существующего роутера; пропустите для создания (необязательно)",
      name: "string: название роутера",
      strategy: "string: smart | priority | cheapest | quota",
      candidates:
        "array: список кандидатов { id, backend, selection?, tier?, tags?, minRemainingPercent?, quotaModelId?, minBalance? }",
      rules: "array: правила эвристик { id, when, prefer, require? } (необязательно)",
    },
    run: async (value) => {
      const args = asRecord(value);
      const id = typeof args.id === "string" ? args.id.trim() : "";
      const payload = {
        name: String(args.name ?? ""),
        description: typeof args.description === "string" ? args.description : undefined,
        strategy: (typeof args.strategy === "string"
          ? args.strategy
          : "smart") as AgentRouter["strategy"],
        unknownQuota: args.unknownQuota as AgentRouter["unknownQuota"],
        cooldownSeconds:
          typeof args.cooldownSeconds === "number" ? args.cooldownSeconds : undefined,
        candidates: Array.isArray(args.candidates)
          ? (args.candidates as AgentRouter["candidates"])
          : [],
        rules: Array.isArray(args.rules) ? (args.rules as AgentRouter["rules"]) : undefined,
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
      return remove(String(args.id ?? ""));
    },
  });
  commands.scope.registerCommand({
    id: "ide.agent.routers.reset",
    palette: false,
    title: "Сбросить встроенный роутер",
    description: "Сбрасывает встроенный роутер auto к заводскому списку вариантов.",
    arguments: { id: "string: id встроенного роутера (auto)" },
    run: async (value) => {
      const args = asRecord(value);
      return reset(String(args.id ?? "auto"));
    },
  });
  commands.scope.registerCommand({
    id: "ide.agent.routers.preview",
    palette: false,
    title: "Проверить выбор роутера на задаче",
    description:
      "Выполняет dry-run роутера на тестовом тексте задачи и возвращает выбранного исполнителя, оценки кандидатов и сработавшие правила.",
    arguments: {
      id: "string: id роутера",
      message: "string: текст тестовой задачи",
      hasImages: "boolean: есть ли изображения (необязательно)",
      fileCount: "number: число прикреплённых файлов (необязательно)",
    },
    run: async (value) => {
      const args = asRecord(value);
      return previewAgentRouterApi({
        id: String(args.id ?? ""),
        message: String(args.message ?? ""),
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
    reset,
    preview: previewAgentRouterApi,
    controlsFor: readAgentControlsForRouter,
  };
}
