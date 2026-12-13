<script setup lang="ts">
import { computed, onMounted, onUnmounted, watchEffect } from "vue";
import { useRoute, useRouter } from "vue-router";
import { isLauncherWindow } from "../modules/launcher/index.ts";
import { brandFaviconHref } from "../modules/appearance/index.ts";
import {
  useProjects,
  projectPathFromParams,
  projectIconUrl,
  hostedProjectIconUrl,
  formatProjectRef,
  githubRepositoryFromParams,
  gitlabProjectFromParams,
  normalizeGitlabInstance,
  normalizeGitlabProjectPath,
  type ProjectLocation,
} from "../modules/project/index.ts";
import { useRunner } from "../modules/runner/index.ts";
import { CommandPalette, provideIdeCommands } from "../modules/ide/index.ts";
import { registerAppUpdateCommands } from "../modules/app-update/index.ts";
import { registerMediaCommands } from "../modules/media/index.ts";
import UiDialogHost from "../common/ui/UiDialogHost.vue";
import UiMessage from "../common/ui/UiMessage.vue";
import UiNoticeHost from "../common/ui/UiNoticeHost.vue";
import { PluginOverlayHost } from "../modules/plugin-runtime/index.ts";
import AppShell from "./layouts/AppShell.vue";

const { error: commandError, api } = provideIdeCommands();
/** Media commands live at app level, not in the tab: an agent may use them while it is closed. */
const mediaCommands = api.createScope("media", () => ({ surface: "media" }));
registerMediaCommands(mediaCommands);
const appUpdateCommands = api.createScope("app-update", () => ({ surface: "app-update" }));
registerAppUpdateCommands(appUpdateCommands);
const { load, projects } = useProjects();
const { connect } = useRunner();
const route = useRoute();
const router = useRouter();
const iconRef = computed(() => (typeof route.query.ref === "string" ? route.query.ref : ""));
const gitlabProject = computed(() => {
  if (route.name !== "gitlab-project") return;
  try {
    const raw = gitlabProjectFromParams(route.params.gitlabPath);
    const instance = normalizeGitlabInstance(raw.instance);
    return { instance, path: normalizeGitlabProjectPath(raw.path, instance) };
  } catch {
    return undefined;
  }
});
const currentProject = computed<ProjectLocation | undefined>(() => {
  if (route.name === "project")
    return projects.value.find(
      (project) => project.path === projectPathFromParams(route.params.projectPath),
    );
  if (route.name === "github-project") {
    const repository = githubRepositoryFromParams(route.params.githubPath);
    const path = formatProjectRef({ kind: "github", repository });
    return {
      id: path,
      path,
      name: repository.split("/").at(-1) || "GitHub",
      iconUrl: hostedProjectIconUrl("github", repository, iconRef.value),
    };
  }
  if (route.name === "gitlab-project") {
    const repository = gitlabProject.value;
    if (!repository) return;
    const path = formatProjectRef({ kind: "gitlab", ...repository });
    return {
      id: path,
      path,
      name: repository.path.split("/").at(-1) || "GitLab",
      iconUrl: hostedProjectIconUrl(
        "gitlab",
        `${repository.instance}/${repository.path}`,
        iconRef.value,
      ),
    };
  }
});
watchEffect(() => {
  const project = currentProject.value;
  const page =
    route.name === "launcher"
      ? "поиск"
      : route.name === "github-project"
        ? formatProjectRef({
            kind: "github",
            repository: githubRepositoryFromParams(route.params.githubPath),
          })
        : route.name === "gitlab-project"
          ? gitlabProject.value
            ? formatProjectRef({ kind: "gitlab", ...gitlabProject.value })
            : "проект"
          : route.name === "settings"
            ? "настройки"
            : "проект";
  document.title = project
    ? `${project.name} — Projector`
    : `Projector — ${route.name === "browser" ? "браузер" : page}`;
  const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (favicon) {
    if (project) {
      // The project endpoint can return SVG, ICO, PNG or another image format.
      favicon.removeAttribute("type");
      favicon.setAttribute("href", projectIconUrl(project));
    } else {
      favicon.type = "image/svg+xml";
      favicon.setAttribute("href", brandFaviconHref());
    }
  }
});
let blurTimer: ReturnType<typeof setTimeout> | undefined;
function cancelHide() {
  clearTimeout(blurTimer);
}
function windowBlur() {
  if (!isLauncherWindow || route.name !== "launcher") return;
  cancelHide();
  blurTimer = setTimeout(() => {
    if (route.name === "launcher" && !document.hasFocus()) {
      void fetch("/api/app/hide", { method: "POST" }).catch(() => undefined);
    }
  }, 100);
}
function showLauncher() {
  if (isLauncherWindow && route.name !== "launcher") void router.push("/");
}

onMounted(() => {
  connect();
  void load();
  window.addEventListener("projector:show", showLauncher);
  window.addEventListener("blur", windowBlur);
  window.addEventListener("focus", cancelHide);
});
onUnmounted(() => {
  cancelHide();
  mediaCommands.dispose();
  window.removeEventListener("projector:show", showLauncher);
  window.removeEventListener("blur", windowBlur);
  window.removeEventListener("focus", cancelHide);
});
</script>

<template>
  <CommandPalette />
  <UiNoticeHost />
  <UiDialogHost />
  <PluginOverlayHost :on-command="(id, args) => api.executeCommand(id, args)" />
  <UiMessage
    as="div"
    tone="danger"
    size="xs"
    v-if="commandError"
    class="command-error"
    role="alert"
  >
    {{ commandError }}<button aria-label="Закрыть сообщение" @click="commandError = ''">×</button>
  </UiMessage>
  <router-view v-if="route.name === 'launcher' || route.name === 'browser'" />
  <AppShell v-else :current-project="currentProject">
    <router-view />
  </AppShell>
</template>

<style scoped>
.command-error {
  position: fixed;
  right: var(--sp-4);
  bottom: var(--sp-4);
  z-index: var(--z-popover);
  max-width: min(480px, calc(100vw - 32px));
  padding: var(--sp-3) var(--sp-4);
  background: var(--bg-2);
  border: 1px solid var(--err);
  border-radius: var(--r-md);
}
.command-error button {
  margin-left: var(--sp-4);
}
</style>
