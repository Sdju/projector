<script setup lang="ts">
import { computed, ref, shallowRef, watch, onUnmounted } from "vue";
import { useRouter } from "vue-router";
import type { RepositoryList } from "@ai-projector/core/modules/workspace/index.ts";
import { projectRoute } from "../../project/index.ts";
import { workspaceRequest } from "../../workspace-api/index.ts";
import { commandArgs, useCommandScope } from "../../../common/utilities/commands.ts";
import UiSidebarHeader from "../../../common/ui/UiSidebarHeader.vue";
import UiSidebarSearch from "../../../common/ui/UiSidebarSearch.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";

const props = defineProps<{ projectId: string; selected: boolean; active?: string }>();
const emit = defineEmits<{ open: [path: string]; reveal: [path: string] }>();
const router = useRouter();
const data = shallowRef<RepositoryList>();
const loading = ref(false);
const error = ref("");
const query = ref("");
const dirty = ref(false);
const expanded = ref(new Set<string>());
const commands = useCommandScope("repositories:" + props.projectId, () => ({
  surface: "repositories",
  projectId: props.projectId,
}));
let request: AbortController | undefined;
async function refresh() {
  request?.abort();
  const current = (request = new AbortController());
  loading.value = true;
  error.value = "";
  try {
    const result = await workspaceRequest(props.projectId, "repositories", {}, current.signal);
    if (!current.signal.aborted) data.value = result;
  } catch (e) {
    if (!current.signal.aborted)
      error.value = e instanceof Error ? e.message : "Ошибка чтения репозиториев";
  } finally {
    if (request === current) loading.value = false;
  }
}
defineExpose({ refresh });
onUnmounted(() => request?.abort());
watch(
  () => props.projectId,
  () => {
    data.value = undefined;
    expanded.value.clear();
    query.value = "";
    dirty.value = false;
    request?.abort();
  },
);
watch(
  () => [props.projectId, props.selected],
  () => {
    if (props.selected) void refresh();
  },
  { immediate: true },
);
const repos = computed(() => data.value?.repositories ?? []);
const visible = computed(() =>
  repos.value.filter(
    (r) =>
      (!dirty.value || r.git?.changes.length) &&
      [r.path || "Корень проекта", r.git?.branch].some((s) =>
        s?.toLowerCase().includes(query.value.trim().toLowerCase()),
      ),
  ),
);
const owner = computed(
  () =>
    repos.value
      .filter((r) => !r.path || props.active?.startsWith(r.path + "/"))
      .sort((a, b) => b.path.length - a.path.length)[0],
);
function repository(value: unknown) {
  const repo = repos.value.find((r) => r.path === commandArgs(value).path);
  if (!repo) throw new Error("Репозиторий не найден");
  return repo;
}
const args = { path: "Путь к репозиторию от корня проекта, пустая строка для корня" };
commands.scope.registerCommand({
  id: "ide.repositories.changed.toggle",
  title: "Только с изменениями",
  description: "Переключает фильтр изменённых репозиториев.",
  run: () => {
    dirty.value = !dirty.value;
  },
});
commands.scope.registerCommand({
  id: "ide.repositories.toggle",
  title: "Показать изменения репозитория",
  description: "Раскрывает или сворачивает список изменённых файлов.",
  arguments: args,
  run: (value) => {
    const { path } = repository(value);
    if (!expanded.value.delete(path)) expanded.value.add(path);
  },
});
commands.scope.registerCommand({
  id: "ide.repositories.open",
  title: "Открыть отдельным проектом",
  description:
    "Открывает выбранный репозиторий в новой вкладке браузера с собственными Git, терминалами и чатами.",
  arguments: args,
  run: (value) => {
    window.open(router.resolve(projectRoute(repository(value).folder)).href, "_blank", "noopener");
  },
});
</script>
<template>
  <section class="repositories">
    <UiSidebarHeader title="Репозитории" :count="repos.length">
      <template #actions
        ><UiButton
          size="sm"
          shape="chip"
          :active="dirty"
          :aria-pressed="dirty"
          @click="commands.run('ide.repositories.changed.toggle')"
          >Изменённые</UiButton
        ></template
      >
    </UiSidebarHeader>
    <UiSidebarSearch v-model="query" placeholder="Путь или ветка…" />
    <div class="list">
      <UiLoader v-if="loading" size="sm" align="center">Поиск репозиториев…</UiLoader>
      <UiMessage v-if="error" tone="danger" variant="padded">{{ error }}</UiMessage>
      <UiMessage v-if="data?.truncated" tone="warning" variant="padded"
        >Достигнут предел поиска. Откройте вложенную папку отдельно.</UiMessage
      >
      <UiMessage v-if="data?.unreadable" tone="warning" variant="padded"
        >Недоступно папок: {{ data.unreadable }}</UiMessage
      >
      <UiMessage v-if="!loading && !error && !visible.length" variant="padded" tone="muted">{{
        repos.length ? "Нет совпадений" : "В папке проекта не найдены Git-репозитории."
      }}</UiMessage>
      <article
        v-for="repo in visible"
        :key="repo.path"
        :class="{ current: active && owner === repo }"
      >
        <div class="row">
          <button
            class="summary"
            :title="repo.folder"
            :aria-expanded="expanded.has(repo.path)"
            @click="commands.run('ide.repositories.toggle', { path: repo.path })"
          >
            <ProjectorIcon name="chevron-right" class="arrow" />
            <span class="info"
              ><strong>{{ repo.path || "Корень проекта" }}</strong
              ><span class="branch"
                ><ProjectorIcon name="git-branch" />
                {{ repo.git?.branch || "Git недоступен" }}</span
              ></span
            >
            <span v-if="repo.git" class="count" :class="{ changed: repo.git.changes.length }">{{
              repo.git.changes.length || "✓"
            }}</span>
          </button>
          <UiButton
            v-if="repo.path"
            shape="icon"
            title="Показать в дереве"
            aria-label="Показать в дереве"
            @click="emit('reveal', repo.path)"
            ><ProjectorIcon name="folder-tree"
          /></UiButton>
          <UiButton
            v-if="repo.path"
            shape="icon"
            title="Открыть отдельным проектом"
            aria-label="Открыть отдельным проектом"
            @click="commands.run('ide.repositories.open', { path: repo.path })"
            ><ProjectorIcon name="external-link"
          /></UiButton>
        </div>
        <template v-if="expanded.has(repo.path)">
          <UiMessage v-if="!repo.git || !repo.git.changes.length" tone="muted" variant="padded">{{
            repo.git ? "Нет изменений" : "Не удалось прочитать статус Git"
          }}</UiMessage>
          <button
            v-for="c in repo.git?.changes"
            :key="c.index + c.worktree + c.path"
            class="file"
            :title="c.path"
            :disabled="c.index === 'D' || c.worktree === 'D'"
            @click="emit('open', repo.path ? repo.path + '/' + c.path : c.path)"
          >
            <code>{{ c.index }}{{ c.worktree }}</code><span>{{ c.path }}</span>
          </button>
        </template>
      </article>
    </div>
  </section>
</template>
<style scoped>
.repositories {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  font-size: var(--fs-xs);
}
.list {
  overflow: auto;
  min-height: 0;
}
article {
  border-bottom: 1px solid var(--line);
  padding: 4px;
}
.current {
  box-shadow: inset 2px 0 var(--accent);
}
.row,
.summary,
.file {
  display: flex;
  align-items: center;
  gap: 4px;
}
.summary,
.file {
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  border: 0;
  padding: 6px;
  border-radius: 6px;
  font: inherit;
}
.summary {
  flex: 1;
  min-width: 0;
}
.summary:hover,
.file:hover {
  background: var(--hover);
}
.arrow,
.count {
  flex: none;
}
.summary[aria-expanded="true"] .arrow {
  transform: rotate(90deg);
}
.info {
  min-width: 0;
  flex: 1;
}
.info strong,
.branch,
.file span {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.branch {
  color: var(--muted);
  margin-top: 3px;
}
.branch svg {
  width: 12px;
  vertical-align: middle;
}
.count {
  color: var(--muted);
}
.changed,
code {
  color: var(--accent);
}
.file {
  width: 100%;
  padding-left: 24px;
  gap: 8px;
}
.file:disabled {
  opacity: 0.55;
  cursor: default;
}
code {
  white-space: pre;
}
</style>
