import { computed, reactive, ref } from "vue";
import { useAgentModes } from "../agent-core/index.ts";
import { clientAgentByBackend, refreshClientAgents } from "../agents-integration/catalog/index.ts";
import { pluginAction } from "../plugins/index.ts";
import { useProviders, type OpenAIProviderPublic } from "../provider/index.ts";
import {
  completeOnboardingRequest,
  fetchOnboardingState,
  skipOnboardingRequest,
  type OnboardingAgentItem,
  type OnboardingCatalogPlugin,
  type OnboardingState,
} from "./api.ts";

export const SETUP_ASSIST_PROMPT =
  "Помоги донастроить Projector: проверь текущие настройки, подключённых агентов и интеграции, и подскажи, что ещё стоит включить для удобной работы.";

export type OnboardingChatTarget =
  | { kind: "external"; backend: string; program: string }
  | { kind: "projector" };

/** Mirrors the server readiness check so the UI updates live right after saving a provider. */
export function isProviderConfigured(provider: OpenAIProviderPublic): boolean {
  if (!provider.enabled || !provider.url.trim()) return false;
  if (provider.kind === "local") return true;
  if (provider.kind === "chatgpt") return provider.hasApiKey || Boolean(provider.account);
  return provider.hasApiKey;
}

/**
 * Picks which external agents are pre-selected when opening the start tab:
 * on first run only detected CLI subscriptions are checked; on revisit current enabled state is kept.
 */
export function initialAgentSelection(state: OnboardingState): Record<string, boolean> {
  const selection: Record<string, boolean> = {};
  for (const agent of state.agents) {
    selection[agent.backend] = state.completed ? agent.enabled : agent.installed && agent.enabled;
  }
  return selection;
}

/** Chooses which chat to open right after finishing onboarding. */
export function choosePostOnboardingTarget(
  selectedBackends: readonly string[],
  agents: readonly OnboardingAgentItem[],
  hasConfiguredProvider: boolean,
): OnboardingChatTarget {
  const chosen = agents.find((agent) => selectedBackends.includes(agent.backend));
  if (chosen) {
    return { kind: "external", backend: chosen.backend, program: chosen.program };
  }
  if (hasConfiguredProvider) return { kind: "projector" };
  return { kind: "projector" };
}

export function useOnboarding() {
  const providersStore = useProviders();
  const agentModes = useAgentModes();

  const state = ref<OnboardingState | null>(null);
  const selected = reactive<Record<string, boolean>>({});
  const loading = ref(false);
  const saving = ref(false);
  const installingPlugin = ref("");
  const error = ref("");
  let initialized = false;

  const agents = computed(() =>
    (state.value?.agents ?? []).map((item) => {
      const client = clientAgentByBackend(item.backend);
      return {
        ...item,
        title: client?.title ?? item.title,
        caption: client?.caption || item.caption,
        icon: client?.icon ?? "terminal",
      };
    }),
  );

  const catalogPlugins = computed(() => state.value?.catalogPlugins ?? []);

  const selectedBackends = computed(() =>
    agents.value.filter((agent) => selected[agent.backend]).map((agent) => agent.backend),
  );

  const configuredProviders = computed(() =>
    providersStore.providers.value.filter(isProviderConfigured),
  );

  const hasMinimumSubscription = computed(
    () => selectedBackends.value.length > 0 || configuredProviders.value.length > 0,
  );

  function syncSelection(next: OnboardingState, newlyAdded: readonly string[] = []): void {
    if (!initialized) {
      const initial = initialAgentSelection(next);
      for (const key of Object.keys(selected)) delete selected[key];
      Object.assign(selected, initial);
      initialized = true;
      return;
    }
    const existing = new Set(next.agents.map((item) => item.backend));
    for (const key of Object.keys(selected)) {
      if (!existing.has(key)) delete selected[key];
    }
    for (const item of next.agents) {
      if (newlyAdded.includes(item.backend)) selected[item.backend] = true;
      else if (!(item.backend in selected)) selected[item.backend] = item.enabled;
    }
  }

  async function load(): Promise<void> {
    loading.value = true;
    error.value = "";
    try {
      const [next] = await Promise.all([
        fetchOnboardingState(),
        providersStore.load(),
        refreshClientAgents().catch(() => undefined),
      ]);
      state.value = next;
      syncSelection(next);
    } catch (reason) {
      error.value =
        reason instanceof Error ? reason.message : "Не удалось загрузить мастер настройки";
    } finally {
      loading.value = false;
    }
  }

  function setAgentSelected(backend: string, enabled: boolean): void {
    selected[backend] = enabled;
  }

  async function installCatalogPlugin(plugin: OnboardingCatalogPlugin): Promise<void> {
    if (installingPlugin.value) return;
    installingPlugin.value = plugin.name;
    error.value = "";
    const previousBackends = new Set((state.value?.agents ?? []).map((item) => item.backend));
    try {
      if (!plugin.installed) {
        await pluginAction("install-source", { source: plugin.source, build: plugin.build });
      }
      if (!plugin.trusted && plugin.requiresTrust) {
        await pluginAction("trust", { id: plugin.name });
      }
      if (!plugin.enabled) {
        await pluginAction("enable", { id: plugin.name });
      }
      await refreshClientAgents();
      const next = await fetchOnboardingState();
      const added = next.agents
        .map((item) => item.backend)
        .filter((id) => !previousBackends.has(id));
      state.value = next;
      syncSelection(next, added);
    } catch (reason) {
      error.value =
        reason instanceof Error ? reason.message : `Не удалось подключить ${plugin.name}`;
      throw reason;
    } finally {
      installingPlugin.value = "";
    }
  }

  async function complete(explicitBackends?: string[]): Promise<OnboardingChatTarget> {
    saving.value = true;
    error.value = "";
    try {
      const backends = explicitBackends ?? selectedBackends.value;
      const next = await completeOnboardingRequest(backends);
      state.value = next;
      await Promise.all([
        agentModes.refresh().catch(() => undefined),
        refreshClientAgents().catch(() => undefined),
      ]);
      return choosePostOnboardingTarget(
        backends,
        next.agents,
        configuredProviders.value.length > 0 || next.configuredProviders > 0,
      );
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : "Не удалось завершить настройку";
      throw reason;
    } finally {
      saving.value = false;
    }
  }

  async function skip(): Promise<void> {
    saving.value = true;
    error.value = "";
    try {
      state.value = await skipOnboardingRequest();
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : "Не удалось пропустить настройку";
      throw reason;
    } finally {
      saving.value = false;
    }
  }

  return {
    state,
    agents,
    catalogPlugins,
    selected,
    selectedBackends,
    configuredProviders,
    hasMinimumSubscription,
    loading,
    saving,
    installingPlugin,
    error,
    load,
    setAgentSelected,
    installCatalogPlugin,
    complete,
    skip,
  };
}
