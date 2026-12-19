<script setup lang="ts">
import { ProjectorIcon } from "../../modules/ui/icons/index.ts";
import { UiMessage } from "../../modules/ui/UiMessage/index.ts";
import { computed, h, onBeforeUnmount, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  useProjects,
  projectPathFromParams,
  projectRoute,
  fetchProjectGithub,
  fetchProjectGitlab,
  ProjectOpening,
} from "../../modules/project/index.ts";
import type { Project } from "../../modules/project/index.ts";
import {
  ProjectMissing,
  ProjectSettings,
  projectSettingsSection,
  useProjectCommands,
} from "../../modules/catalog/index.ts";
import { RunMenu, useProjectRunCommands } from "../../modules/runner/index.ts";
import { DevcontainerTrust } from "../../modules/docker/index.ts";
import {
  ProjectWorkspace,
  integrationTabViews,
  type TabViews,
} from "../../modules/workspace/index.ts";
import { registerWorkspaceProfile } from "../../modules/workspace-api/index.ts";
import {
  createGithubEnabledLocalProfile,
  GithubRepositoryInfoLoader,
} from "../../modules/github-workspace/index.ts";
import {
  createGitlabEnabledLocalProfile,
  GitlabRepositoryInfoLoader,
} from "../../modules/gitlab-workspace/index.ts";
import { useIdeCommands } from "../../modules/ide/index.ts";
import { useCommandScope } from "../../modules/ui/commands/index.ts";
import { bindProjectAppearance } from "../../modules/appearance/index.ts";
import { UiButton } from "../../modules/ui/UiButton/index.ts";
import { projectInitPrompt, requestChatTab, useAgent } from "../../modules/agent/index.ts";
import { settingsTabViews } from "../../modules/app-settings/index.ts";
import { fetchOnboardingState } from "../../modules/onboarding/index.ts";
import { currentPluginProject, setPluginProject } from "../../modules/plugin-runtime/index.ts";
import { refreshClientAgents } from "../../modules/agents-integration/catalog/index.ts";
import { botHomeTarget, readBot } from "../../modules/agent-bots/index.ts";

const { api: ide } = useIdeCommands();
const route = useRoute();
const router = useRouter();
const { projects, openPath } = useProjects();

const settings = ref<InstanceType<typeof ProjectSettings>>();
const settingsDirty = ref(false);

// Set when the local project's `origin` points at a code host; adds issues and the info tab.
const githubRepository = ref<string | null>(null);
const gitlabRepository = ref<{ instance: string; path: string } | null>(null);

// The settings form keeps unsaved edits, so its tab stays mounted while it moves between docks.
const tabViews = computed<TabViews>(() => {
  const gitlab = gitlabRepository.value;
  const github = githubRepository.value;
  return {
    ...settingsTabViews,
    ...(gitlab ? integrationTabViews("GitLab") : github ? integrationTabViews("GitHub") : {}),
    repository: gitlab
      ? {
          component: GitlabRepositoryInfoLoader,
          keepAlive: true,
          props: () => ({ instance: gitlab.instance, path: gitlab.path }),
        }
      : {
          component: GithubRepositoryInfoLoader,
          keepAlive: true,
          props: () => ({ repository: github ?? "" }),
        },
    project: {
      keepAlive: true,
      ownKeys: true,
      component: () =>
        project.value &&
        h(ProjectSettings, {
          ref: settings,
          project: project.value,
          onDirty: (value: boolean) => (settingsDirty.value = value),
          afterRemove: () => router.push("/"),
        }),
    },
  };
});

const projectId = ref("");
const workspace = ref<InstanceType<typeof ProjectWorkspace>>();
/** Project packages follow the open project; user-wide plugins stay active everywhere. */
async function syncProjectPlugins(id: string) {
  await setPluginProject(id);
  // A late reset from the previous project must not remove the next project's agents.
  if (currentPluginProject() === id) await refreshClientAgents(id);
}
watch(projectId, (id) => void syncProjectPlugins(id), { immediate: true });
onBeforeUnmount(() => void syncProjectPlugins(""));
// Registered even without a repository so the agent always sees a stable command; disabled until then.
const githubCommands = useCommandScope("project:github", () => ({
  surface: "project",
  projectId: projectId.value || null,
  repository: githubRepository.value ?? null,
}));
githubCommands.scope.registerCommand({
  id: "ide.github.repository.info",
  title: "Информация о репозитории GitHub",
  description:
    "Открывает вкладку с описанием, статистикой и метаданными репозитория GitHub проекта.",
  enabled: () => !!githubRepository.value && !!workspace.value,
  run: () => workspace.value?.openTab("repository"),
});
const gitlabCommands = useCommandScope("project:gitlab", () => ({
  surface: "project",
  projectId: projectId.value || null,
  instance: gitlabRepository.value?.instance ?? null,
  path: gitlabRepository.value?.path ?? null,
}));
gitlabCommands.scope.registerCommand({
  id: "ide.gitlab.repository.info",
  title: "Информация о проекте GitLab",
  description:
    "Открывает вкладку с описанием, статистикой и метаданными проекта GitLab локального проекта.",
  enabled: () => !!gitlabRepository.value && !!workspace.value,
  run: () => workspace.value?.openTab("repository"),
});
// A project created by this visit gets an agent tab with a suggested initialization request.
let initProjectId = "";
/** A notification opens the project together with the job, chat or settings section it points at. */
function openInboxTarget() {
  if (!workspace.value || !project.value || route.path !== projectRoute(project.value.path)) return;
  const canvasId = typeof route.query.canvas === "string" ? route.query.canvas : "";
  const job = typeof route.query.job === "string" ? route.query.job : "";
  const chat = typeof route.query.chat === "string" ? route.query.chat : "";
  const bot = typeof route.query.bot === "string" ? route.query.bot : "";
  const section = typeof route.query.settings === "string" ? route.query.settings : "";
  if (!canvasId && !job && !chat && !section && !bot) return;
  if (bot) {
    void (async () => {
      const record = await readBot(bot);
      if (record.projectId && record.projectId !== projectId.value)
        throw new Error("Бот принадлежит другому проекту");
      const target = await botHomeTarget(record, record.projectId ?? "");
      workspace.value?.openTab(target.tab, target.params, { preview: false });
    })()
      .catch((error) => {
        openError.value = error instanceof Error ? error.message : "Не удалось открыть бота";
      })
      .finally(() => {
        const query = { ...route.query };
        delete query.bot;
        void router.replace({ path: route.path, query });
      });
    return;
  }
  if (canvasId)
    void ide
      .executeCommand(
        "ide.canvas.open",
        { canvasId, blockId: route.query.block },
        { scope: "editor:" + projectId.value },
      )
      .catch((error) => {
        openError.value = String(error);
      });
  else if (job) workspace.value?.openTab("agent-job", { job });
  else if (chat) {
    if (!requestChatTab(projectId.value, chat)) workspace.value?.openTab("agent", { chatId: chat });
  } else if (section) {
    projectSettingsSection.value = section;
    workspace.value?.openTab("project");
  }
  const query = { ...route.query };
  delete query.canvas;
  delete query.block;
  delete query.job;
  delete query.chat;
  delete query.settings;
  void router.replace({ path: route.path, query });
}
// Checked once per page load so the start tab auto-opens on first run without fighting user tabs.
let onboardingChecked = false;
async function openOnboardingIfNeeded(targetProjectId: string) {
  if (onboardingChecked) return;
  onboardingChecked = true;
  try {
    const state = await fetchOnboardingState({ checkOnly: true });
    if (!state.needsOnboarding) return;
    if (projectId.value !== targetProjectId || !workspace.value) return;
    workspace.value.openTab("start", undefined, { preview: false });
  } catch {
    // Offline or mocked environment: leave the workspace as is.
  }
}
function suggestInit(instance: unknown) {
  workspace.value = instance as InstanceType<typeof ProjectWorkspace> | undefined;
  if (!workspace.value) return;
  openInboxTarget();
  if (!initProjectId || initProjectId !== projectId.value) {
    void openOnboardingIfNeeded(projectId.value);
    return;
  }
  const id = initProjectId;
  initProjectId = "";
  const agent = useAgent(id);
  if (!agent.draft.value.trim() && !agent.turns.value.length) agent.draft.value = projectInitPrompt;
  workspace.value.openTab("agent");
  void openOnboardingIfNeeded(id);
}
// The inbox may link to settings of the project that is already open; the page is not remounted then.
watch(
  [
    () => route.path,
    () => route.query.canvas,
    () => route.query.block,
    () => route.query.job,
    () => route.query.chat,
    () => route.query.bot,
    () => route.query.settings,
  ],
  () => {
    if (workspace.value) openInboxTarget();
  },
);
const missing = ref(false);
const opening = ref(false);
const openError = ref("");
const project = computed(() => projects.value.find((item) => item.id === projectId.value));
const runCommands = useProjectRunCommands(() => (missing.value ? undefined : project.value));
useProjectCommands(
  () => project.value,
  () => settingsDirty.value,
);

const reload = ref(0);
function restored(item: Project) {
  const canonical = projectRoute(item.path);
  if (route.path === canonical) reload.value++;
  else void router.replace(canonical);
}
// Query-only navigation opens a workspace tab without resolving the project again.
watch(
  [() => projectPathFromParams(route.params.projectPath), reload],
  async ([path], _, onCleanup) => {
    let active = true;
    let dispose: (() => void) | undefined;
    onCleanup(() => {
      active = false;
      dispose?.();
      void bindProjectAppearance(null).catch(() => undefined);
    });
    projectId.value = "";
    githubRepository.value = null;
    gitlabRepository.value = null;
    missing.value = false;
    openError.value = "";
    opening.value = true;
    try {
      const { project: item, missing: gone, created } = await openPath(path);
      // Detect `origin` before the workspace mounts so it opens with the matching local profile.
      const [github, gitlab] =
        gone || item.environment
          ? [null, null]
          : await Promise.all([
              fetchProjectGithub(item.id).then(
                (data) => data.repository,
                () => null,
              ),
              fetchProjectGitlab(item.id).then(
                (data) => data.repository,
                () => null,
              ),
            ]);
      if (active) {
        githubRepository.value = github;
        gitlabRepository.value = gitlab;
        dispose = gitlab
          ? registerWorkspaceProfile(
              item.id,
              createGitlabEnabledLocalProfile(item.id, gitlab.instance, gitlab.path),
            )
          : github
            ? registerWorkspaceProfile(item.id, createGithubEnabledLocalProfile(item.id, github))
            : undefined;
        projectId.value = item.id;
        initProjectId = created && !gone ? item.id : "";
        missing.value = gone;
        void bindProjectAppearance(item.id).catch(() => undefined);
        const canonical = projectRoute(item.path);
        if (route.path !== canonical) await router.replace({ path: canonical, query: route.query });
      }
    } catch (err) {
      if (active)
        openError.value = err instanceof Error ? err.message : "Не удалось открыть проект";
    } finally {
      if (active) opening.value = false;
    }
  },
  { immediate: true },
);
</script>

<template>
  <section v-if="project && missing" class="project-page">
    <ProjectMissing
      :key="project.id"
      :project="project"
      @restored="restored"
      @removed="router.push('/')"
    />
  </section>
  <section v-else-if="project" class="project-page">
    <DevcontainerTrust :key="`${project.id}:${project.path}`" :project-id="project.id" />
    <ProjectWorkspace
      :ref="suggestInit"
      :key="`${project.id}:${project.path}`"
      :project-id="project.id"
      :project-settings-dirty="settingsDirty"
      :before-close-project-settings="() => settings?.canLeave() ?? true"
      :save-project-settings="() => settings?.save()"
      :tab-views="tabViews"
    >
      <template #project-run>
        <RunMenu :project="project" :run="runCommands.run" />
      </template>
      <template v-if="gitlabRepository || githubRepository" #project-repository>
        <UiButton
          v-if="gitlabRepository"
          shape="icon"
          size="sm"
          title="Информация о проекте GitLab"
          aria-label="Информация о проекте GitLab"
          data-command="ide.gitlab.repository.info"
          @click="gitlabCommands.run('ide.gitlab.repository.info')"
        >
          <ProjectorIcon name="simple-icons:gitlab" aria-hidden="true" />
        </UiButton>
        <UiButton
          v-else-if="githubRepository"
          shape="icon"
          size="sm"
          title="Информация о репозитории"
          aria-label="Информация о репозитории"
          data-command="ide.github.repository.info"
          @click="githubCommands.run('ide.github.repository.info')"
        >
          <ProjectorIcon name="simple-icons:github" aria-hidden="true" />
        </UiButton>
      </template>
    </ProjectWorkspace>
  </section>
  <section v-else-if="opening" class="project-page"><ProjectOpening /></section>
  <section v-else class="not-found project-page">
    <UiMessage
      size="xs"
      variant="padded"
      tone="danger"
      flush
      class="msg"
      :role="openError ? 'alert' : undefined"
    >
      {{ openError || "проект не найден" }}
    </UiMessage>
    <UiButton size="sm" @click="router.push('/')">К списку проектов</UiButton>
  </section>
</template>

<style scoped>
.not-found {
  align-items: flex-start;
  gap: var(--sp-2);
  padding: var(--sp-4);
}
</style>
