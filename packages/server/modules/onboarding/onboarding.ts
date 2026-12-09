import { os } from "@ai-projector/core/modules/os/index.ts";
import { listAgentBackends, type AgentBackendSummary } from "../agent/index.ts";
import { HttpError } from "../http/index.ts";
import { discoverPlugins, loadStaticCatalog, type PluginSearchResult } from "../plugins/index.ts";
import { preferences, setDisabledAgents, setOnboardingCompleted } from "../preferences/index.ts";
import {
  envFallbackFromProcess,
  loadPublicProviders,
  type OpenAIProviderPublic,
} from "../providers/index.ts";

export interface OnboardingAgentItem {
  backend: string;
  program: string;
  title: string;
  caption: string;
  enabled: boolean;
  installed: boolean;
}

export interface OnboardingCatalogPlugin {
  name: string;
  version: string;
  description: string;
  source: string;
  build: boolean;
  installed: boolean;
  enabled: boolean;
  trusted: boolean;
  requiresTrust: boolean;
}

export interface OnboardingState {
  completed: boolean;
  needsOnboarding: boolean;
  agents: OnboardingAgentItem[];
  catalogPlugins: OnboardingCatalogPlugin[];
  configuredProviders: number;
  hasAnySubscription: boolean;
}

export interface CompleteOnboardingInput {
  /** External agent backend ids that should remain enabled; all other toggleable agents are disabled. */
  enabledBackends?: string[];
  /** Skip the minimum subscription check and mark onboarding as completed. */
  skip?: boolean;
}

/** A provider counts as configured when it is enabled, has an endpoint, and has credentials (or is local). */
export function isProviderConfigured(provider: OpenAIProviderPublic): boolean {
  if (!provider.enabled || !provider.url.trim()) return false;
  if (provider.kind === "local") return true;
  if (provider.kind === "chatgpt") return provider.hasApiKey || Boolean(provider.account);
  return provider.hasApiKey;
}

function isAgentInstalled(backend: AgentBackendSummary): boolean {
  const command = backend.terminal?.executable ?? backend.terminal?.program ?? backend.program;
  return command ? os.tools.commandExists(command) : false;
}

function isOfficialAgentCatalogEntry(name: string, description: string): boolean {
  return /(?:^|[-/])agent(?:s)?$/i.test(name) || /агент|agent/i.test(description);
}

const FALLBACK_OFFICIAL_AGENT_PLUGINS: readonly PluginSearchResult[] = [
  {
    name: "@ai-projector/claude-code-agent",
    version: "1.0.0",
    description: "Claude Code через Anthropic Agent SDK для Projector",
    official: true,
    source: "github:Sdju/projector#master:plugins/claude-code",
    build: true,
  },
  {
    name: "@ai-projector/cursor-agent",
    version: "1.1.0",
    description: "Cursor Agent через ACP-совместимый stdio для Projector",
    official: true,
    source: "github:Sdju/projector#master:plugins/cursor",
    build: true,
  },
];

const CATALOG_WAIT_MS = 2_500;

async function readOfficialCatalogEntries(): Promise<readonly PluginSearchResult[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const catalog = await Promise.race([
      loadStaticCatalog(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), CATALOG_WAIT_MS);
        timer.unref?.();
      }),
    ]);
    if (catalog?.plugins.length) return catalog.plugins;
  } finally {
    if (timer) clearTimeout(timer);
  }
  return FALLBACK_OFFICIAL_AGENT_PLUGINS;
}

/** Reads the current onboarding state: installed CLI agents, official agent plugins, and configured providers. */
export async function getOnboardingState(
  options: { checkOnly?: boolean } = {},
): Promise<OnboardingState> {
  const prefs = await preferences();
  if (options.checkOnly && prefs.onboardingCompleted) {
    return {
      completed: true,
      needsOnboarding: false,
      agents: [],
      catalogPlugins: [],
      configuredProviders: 0,
      hasAnySubscription: true,
    };
  }
  const [providersPayload, installedPlugins, catalogEntries] = await Promise.all([
    loadPublicProviders(envFallbackFromProcess()),
    discoverPlugins(),
    readOfficialCatalogEntries(),
  ]);
  const disabled = new Set(prefs.disabledAgents);
  const externalBackends = listAgentBackends().filter(
    (backend) => !backend.builtin && !backend.projectId,
  );
  const agents: OnboardingAgentItem[] = externalBackends.map((backend) => ({
    backend: backend.id,
    program: backend.program ?? backend.terminal?.program ?? backend.id,
    title: backend.label,
    caption: backend.caption ?? "",
    enabled: !disabled.has(backend.id),
    installed: isAgentInstalled(backend),
  }));

  const installedByName = new Map(installedPlugins.plugins.map((plugin) => [plugin.id, plugin]));
  const catalogPlugins: OnboardingCatalogPlugin[] = [];
  for (const entry of catalogEntries) {
    const installed = installedByName.get(entry.name);
    const isAgentPlugin =
      (installed && installed.agents.length > 0) ||
      isOfficialAgentCatalogEntry(entry.name, entry.description ?? "");
    if (!isAgentPlugin) continue;
    catalogPlugins.push({
      name: entry.name,
      version: entry.version,
      description: entry.description ?? "",
      source: entry.source,
      build: entry.build === true,
      installed: Boolean(installed),
      enabled: installed?.enabled === true,
      trusted: installed?.trusted === true,
      requiresTrust:
        installed?.requiresTrust ??
        (installed ? installed.code || installed.agents.length > 0 : true),
    });
  }

  const configuredProviders = providersPayload.providers.filter(isProviderConfigured).length;
  const enabledExternalAgents = agents.filter((agent) => agent.enabled).length;
  const hasAnySubscription = configuredProviders > 0 || enabledExternalAgents > 0;

  return {
    completed: prefs.onboardingCompleted,
    needsOnboarding: !prefs.onboardingCompleted,
    agents,
    catalogPlugins,
    configuredProviders,
    hasAnySubscription,
  };
}

/**
 * Applies the selected subscriptions (disabling unselected external agents) and marks onboarding done.
 * Without `skip`, requires at least one enabled external agent or one configured Projector provider.
 */
export async function completeOnboarding(
  input: CompleteOnboardingInput = {},
): Promise<OnboardingState> {
  if (!input.skip) {
    const externalBackends = listAgentBackends().filter(
      (backend) => !backend.builtin && !backend.projectId,
    );
    const enabledBackends = Array.isArray(input.enabledBackends)
      ? input.enabledBackends.filter((id): id is string => typeof id === "string")
      : undefined;

    const providersPayload = await loadPublicProviders(envFallbackFromProcess());
    const configuredProviders = providersPayload.providers.filter(isProviderConfigured).length;

    let enabledExternalCount: number;
    if (enabledBackends !== undefined) {
      const enabledSet = new Set(enabledBackends);
      enabledExternalCount = externalBackends.filter((backend) =>
        enabledSet.has(backend.id),
      ).length;
    } else {
      const prefs = await preferences();
      const disabled = new Set(prefs.disabledAgents);
      enabledExternalCount = externalBackends.filter((backend) => !disabled.has(backend.id)).length;
    }

    if (enabledExternalCount === 0 && configuredProviders === 0) {
      throw new HttpError(
        400,
        "Активируйте хотя бы одного агента или настройте провайдер для Projector",
      );
    }

    if (enabledBackends !== undefined) {
      const enabledSet = new Set(enabledBackends);
      const disabled = externalBackends
        .filter((backend) => !enabledSet.has(backend.id))
        .map((backend) => backend.id);
      await setDisabledAgents(disabled);
    }
  }

  await setOnboardingCompleted(true);
  return getOnboardingState();
}

/** Resets the onboarding completion flag so the start tab opens again on next visit. */
export async function resetOnboarding(): Promise<OnboardingState> {
  await setOnboardingCompleted(false);
  return getOnboardingState();
}
