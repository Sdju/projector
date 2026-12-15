<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiControl, { type UiControlHandle } from "../../../../../common/ui/UiControl.vue";
import UiLoader from "../../../../../common/ui/UiLoader.vue";
import UiMessage from "../../../../../common/ui/UiMessage.vue";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import type { GitBranch } from "@ai-projector/core/modules/workspace/index.ts";
import ContextMenu from "../../../../../common/ui/ContextMenu.vue";
import EntryDialog from "../../../../../common/ui/EntryDialog.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import type { ContextMenuItem } from "../../../../../common/ui/context-menu.ts";
import { type useCommandScope } from "../../../../../common/utilities/commands.ts";
import { notify, toastErrors } from "../../../../../common/utilities/notice.ts";
import { relativeTime } from "../../../../../common/utilities/commit-format.ts";
import { registerBranchCommands } from "../lib/branch-commands.ts";
import { registerSyncCommands } from "../lib/sync-commands.ts";
import type { GitBranchesState } from "../lib/git-branches.ts";

const props = defineProps<{
  branches: GitBranchesState;
  commands: ReturnType<typeof useCommandScope>;
  /** Растёт при каждом обновлении Git: список веток перечитывается следом. */
  revision: number;
  /** Сохраняет открытые файлы до смены ветки; бросает ошибку при неудаче. */
  prepare: (action: string, paths: string[]) => Promise<void>;
  /** Приводит вкладки в соответствие с файлами новой ветки. */
  applied: (action: string, paths: string[]) => Promise<void>;
  /** Перечитывает обзор изменений и историю. */
  reload: () => Promise<void>;
}>();
const open = defineModel<boolean>("open", { default: false });
const target = defineModel<string>("target", { default: "" });
const { state, error, loading } = props.branches;
toastErrors(() => error.value);
const filter = ref("");
const searchInput = ref<UiControlHandle>();
const menu = ref<InstanceType<typeof ContextMenu>>();
const dialog = ref<InstanceType<typeof EntryDialog>>();
let submit: ((name: string) => Promise<void>) | undefined;
const now = ref(Date.now());
const clock = setInterval(() => (now.value = Date.now()), 60_000);
onBeforeUnmount(() => clearInterval(clock));

const current = computed(() => state.value.branches.find((branch) => branch.current));
const label = computed(() =>
  state.value.detached ? `HEAD · ${state.value.current}` : state.value.current,
);
const visible = computed(() => {
  const text = filter.value.trim().toLowerCase();
  const rows = state.value.branches.filter((branch) => branch.name.toLowerCase().includes(text));
  return [
    { label: "Локальные", rows: rows.filter((branch) => branch.kind === "local") },
    { label: "Удалённые", rows: rows.filter((branch) => branch.kind === "remote") },
  ].filter((group) => group.rows.length);
});
const createCandidate = computed(() => {
  const name = filter.value.trim();
  if (!name || /\s/.test(name)) return "";
  if (state.value.branches.some((branch) => branch.kind === "local" && branch.name === name))
    return "";
  return name;
});
async function createFromFilter() {
  const name = createCandidate.value;
  if (!name) return;
  await props.commands.run("ide.git.branch.create", { name });
  open.value = false;
}
function ask(
  title: string,
  value: string,
  description: string,
  run: (name: string) => Promise<void>,
) {
  submit = run;
  void dialog.value?.open({ title, value, description });
}
async function onSubmit(name: string) {
  try {
    await submit?.(name);
    dialog.value?.close();
  } catch (err) {
    dialog.value?.fail(err instanceof Error ? err.message : "Не удалось выполнить действие");
  }
}
const busy = ref(false);
registerBranchCommands({
  branches: props.branches,
  commands: props.commands,
  prepare: props.prepare,
  applied: props.applied,
  reload: props.reload,
  open,
  target,
  busy,
  label: () => label.value,
  ask,
});
const syncMenu = ref<InstanceType<typeof ContextMenu>>();
const syncAnchor = ref<HTMLElement>();
const { syncing } = registerSyncCommands({
  branches: props.branches,
  commands: props.commands,
  prepare: props.prepare,
  applied: props.applied,
  reload: props.reload,
  busy,
  notify: (message) => notify(syncAnchor.value, message),
});
const hasRemote = computed(() => state.value.available && state.value.remotes.length > 0);
const canSync = computed(
  () =>
    hasRemote.value && !state.value.detached && state.value.branches.some((item) => item.current),
);
/** Одна явная кнопка для того, что сейчас важнее; остальные действия — в меню. */
const primary = computed(() => {
  const branch = current.value;
  if (!canSync.value || !branch) return undefined;
  if (!branch.upstream || branch.gone)
    return {
      action: "push" as const,
      icon: "cloud-upload",
      count: 0,
      title: branch.gone
        ? "Upstream удалён: опубликовать ветку заново"
        : `Опубликовать ветку ${branch.name}`,
    };
  // Разошедшиеся ветки требуют выбора: один клик не должен молча сливать или форсировать push.
  if (branch.ahead > 0 && branch.behind > 0) return undefined;
  if (branch.behind > 0)
    return {
      action: "pull" as const,
      icon: "arrow-down",
      count: branch.behind,
      title: `Стянуть изменения: ↓${branch.behind}`,
    };
  if (branch.ahead > 0)
    return {
      action: "push" as const,
      icon: "arrow-up",
      count: branch.ahead,
      title: `Отправить коммиты: ↑${branch.ahead}`,
    };
  return undefined;
});
const diverged = computed(() => {
  const branch = current.value;
  return canSync.value && !!branch && branch.ahead > 0 && branch.behind > 0;
});
const syncItems = computed<ContextMenuItem[]>(() => {
  const { item } = props.commands;
  const branch = current.value;
  const pull = item("ide.git.sync.pull");
  const push = item("ide.git.sync.push");
  return [
    item("ide.git.sync.fetch"),
    {
      ...pull,
      label: branch?.behind ? `Стянуть изменения` : pull.label,
      hint: branch?.behind ? { text: `↓${branch.behind}` } : undefined,
    },
    {
      ...push,
      label: branch && (!branch.upstream || branch.gone) ? "Опубликовать ветку" : push.label,
      hint: branch?.ahead ? { text: `↑${branch.ahead}` } : undefined,
    },
  ];
});
function openSyncMenu(event: MouseEvent | KeyboardEvent) {
  props.commands.scope.activate();
  void syncMenu.value?.open(event);
}
function runPrimary() {
  const action = primary.value?.action;
  if (action) props.commands.run(`ide.git.sync.${action}`);
}

const menuItems = computed<ContextMenuItem[]>(() => {
  const branch = state.value.branches.find((item) => item.name === target.value);
  const args = { name: target.value };
  const { item } = props.commands;
  return [
    item("ide.git.branch.checkout", args),
    item("ide.git.branch.create", { fromTarget: true }, { label: "Создать ветку отсюда…" }),
    ...(branch?.kind === "remote"
      ? [item("ide.git.branch.track", args, { label: "Создать локальную без переключения" })]
      : []),
    ...(branch?.kind === "local"
      ? [
          item("ide.git.sync.pull", args, {
            label: "Подтянуть изменения",
            separator: true,
          }),
          item("ide.git.sync.push", args, {
            label: !branch.upstream || branch.gone ? "Опубликовать ветку" : "Отправить коммиты",
          }),
        ]
      : []),
    ...(branch?.kind === "local" && !branch.current
      ? [
          item("ide.git.branch.rename", args, { separator: true }),
          item("ide.git.branch.delete", args, { danger: true }),
        ]
      : branch?.kind === "local"
        ? [item("ide.git.branch.rename", args, { separator: true })]
        : []),
  ];
});
function context(event: MouseEvent | KeyboardEvent, name: string) {
  target.value = name;
  props.commands.scope.activate();
  void menu.value?.open(event);
}
const syncText = (branch: GitBranch) =>
  [branch.ahead ? `↑${branch.ahead}` : "", branch.behind ? `↓${branch.behind}` : ""]
    .filter(Boolean)
    .join(" ");

watch(
  () => props.revision,
  () => void props.branches.load(),
  { immediate: true },
);
watch(open, (value) => {
  if (value) {
    void props.branches.load();
    void nextTick(() => searchInput.value?.focus());
  } else filter.value = "";
});
</script>

<template>
  <section class="branch-bar" aria-label="Ветки Git" @keydown.escape="open && (open = false)">
    <div class="bar">
      <button
        class="current"
        :aria-expanded="open"
        :title="state.detached ? 'HEAD отсоединён от ветки' : `Ветка ${label} — переключить`"
        data-command="ide.git.branch.toggle"
        @click="commands.run('ide.git.branch.toggle')"
      >
        <ProjectorIcon name="git-branch" class="icon" aria-hidden="true" />
        <span class="name u-truncate">{{ label }}</span>
        <span
          v-if="!canSync && current && syncText(current)"
          class="sync"
          title="Относительно upstream"
        >
          {{ syncText(current) }}
        </span>
        <ProjectorIcon name="chevron-down" class="chevron" :class="{ open }" aria-hidden="true" />
      </button>
      <div
        v-if="canSync"
        ref="syncAnchor"
        class="remote-actions"
        role="group"
        aria-label="Синхронизация с удалённым репозиторием"
      >
        <div v-if="primary" class="sync-pill">
          <UiButton
            size="sm"
            appearance="quiet"
            class="sync-primary"
            :busy="syncing === primary.action"
            :disabled="busy"
            :title="primary.title"
            :aria-label="primary.title"
            :data-command="`ide.git.sync.${primary.action}`"
            @click="runPrimary"
          >
            <ProjectorIcon :name="primary.icon" class="sync-icon" aria-hidden="true" />
            <span v-if="primary.count" class="sync-count">{{ primary.count }}</span>
          </UiButton>
          <UiButton
            size="sm"
            appearance="quiet"
            class="sync-caret"
            :busy="!!syncing && syncing !== primary.action"
            :disabled="busy && !syncing"
            title="Fetch, pull и push"
            aria-label="Действия с удалённым репозиторием"
            @click="openSyncMenu"
          >
            <ProjectorIcon name="chevron-down" class="sync-caret-icon" aria-hidden="true" />
          </UiButton>
        </div>
        <UiButton
          v-else-if="diverged && current"
          size="sm"
          appearance="quiet"
          class="sync-diverged"
          :busy="!!syncing"
          :disabled="busy && !syncing"
          title="Ветка разошлась с upstream — выбрать действие"
          aria-label="Действия с удалённым репозиторием"
          @click="openSyncMenu"
        >
          <span class="sync-count">{{ syncText(current) }}</span>
          <ProjectorIcon name="chevron-down" class="sync-caret-icon" aria-hidden="true" />
        </UiButton>
        <UiButton
          v-else
          shape="icon"
          size="sm"
          class="sync-more"
          :busy="!!syncing"
          :disabled="busy && !syncing"
          title="Fetch, pull и push"
          aria-label="Действия с удалённым репозиторием"
          @click="openSyncMenu"
        >
          <ProjectorIcon name="ellipsis" aria-hidden="true" />
        </UiButton>
      </div>
    </div>
    <div v-if="open" class="picker">
      <div class="picker-head">
        <UiControl
          ref="searchInput"
          grow
          appearance="inset"
          v-model="filter"
          type="search"
          placeholder="Найти или создать ветку"
          aria-label="Найти ветку"
          @keydown.stop
          @keydown.escape="open = false"
        />
        <UiButton
          shape="icon"
          size="sm"
          title="Новая ветка"
          aria-label="Новая ветка"
          :disabled="busy"
          data-command="ide.git.branch.create"
          @click="commands.run('ide.git.branch.create')"
        >
          <ProjectorIcon name="plus" aria-hidden="true" />
        </UiButton>
      </div>
      <button
        v-if="createCandidate"
        class="row create-row"
        :disabled="busy"
        data-command="ide.git.branch.create"
        @click="createFromFilter"
      >
        <ProjectorIcon name="plus" class="mark" aria-hidden="true" />
        <span class="label u-truncate">Создать ветку «{{ createCandidate }}»</span>
      </button>
      <UiLoader v-if="loading && !state.branches.length" class="note">загрузка…</UiLoader>
      <UiMessage
        v-else-if="!visible.length && !createCandidate && !error"
        class="note"
        tone="muted"
        size="xs"
        flush
        >Веток нет.</UiMessage
      >
      <template v-for="group in visible" :key="group.label">
        <h4>{{ group.label }}</h4>
        <ul>
          <li v-for="branch in group.rows" :key="branch.name">
            <button
              class="row"
              :class="{ current: branch.current }"
              :disabled="busy"
              :title="`${branch.name}\n${branch.subject}\n${branch.hash}${branch.upstream ? `\nupstream: ${branch.upstream}${branch.gone ? ' (удалён)' : ''}` : ''}`"
              @click="commands.run('ide.git.branch.checkout', { name: branch.name })"
              @focus="target = branch.name"
              @contextmenu="context($event, branch.name)"
              @keydown.shift.f10.prevent="context($event, branch.name)"
            >
              <ProjectorIcon
                name="check"
                v-if="branch.current"
                class="mark"
                aria-label="Текущая ветка"
              />
              <span v-else class="mark" />
              <span class="label u-truncate">{{ branch.name }}</span>
              <span v-if="branch.gone" class="gone" title="Upstream удалён">upstream удалён</span>
              <span v-if="syncText(branch)" class="sync">{{ syncText(branch) }}</span>
              <span class="when">{{ relativeTime(branch.date, now) }}</span>
            </button>
          </li>
        </ul>
      </template>
    </div>
    <ContextMenu ref="menu" :items="menuItems" label="Действия ветки" />
    <ContextMenu ref="syncMenu" :items="syncItems" label="Синхронизация Git" />
    <EntryDialog ref="dialog" @submit="onSubmit" />
  </section>
</template>

<style scoped>
.branch-bar {
  flex-shrink: 0;
  border-bottom: 1px solid var(--line);
}
.bar {
  display: flex;
  align-items: stretch;
  min-height: 32px;
}
.current {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px var(--sp-2) 6px var(--sp-3);
  border-radius: 0;
  text-align: left;
  font-size: var(--fs-xs);
  color: var(--text);
}
.current:hover {
  background: var(--hover);
}
.icon {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--run);
}
.name {
  min-width: 0;
  font-family: var(--mono);
}
.sync {
  flex-shrink: 0;
  font: var(--fs-2xs) var(--mono);
  color: var(--warn);
}
.remote-actions {
  display: flex;
  align-items: stretch;
  flex-shrink: 0;
  border-left: 1px solid var(--line);
}
.sync-pill {
  display: inline-flex;
  align-items: stretch;
}
.sync-primary {
  height: 100%;
  min-height: 0;
  padding: 0 10px;
  gap: 4px;
  border: 0;
  border-radius: 0;
  color: var(--warn);
}
.sync-caret {
  height: 100%;
  min-height: 0;
  padding: 0 8px;
  border: 0;
  border-left: 1px solid var(--line);
  border-radius: 0;
  color: var(--muted);
}
.sync-diverged {
  height: 100%;
  min-height: 0;
  padding: 0 8px;
  gap: 4px;
  border: 0;
  border-radius: 0;
  color: var(--warn);
}
.sync-more {
  width: 32px;
  height: 100%;
  min-height: 0;
  border: 0;
  border-radius: 0;
}
.sync-icon {
  width: 13px;
  height: 13px;
}
.sync-caret-icon {
  width: 12px;
  height: 12px;
}
.sync-count {
  font: var(--fs-2xs) var(--mono);
}
.chevron {
  width: 12px;
  height: 12px;
  margin-left: auto;
  flex-shrink: 0;
  color: var(--faint);
}
.chevron.open {
  transform: rotate(180deg);
}
.picker {
  padding-bottom: var(--sp-2);
  border-top: 1px solid var(--line);
  max-height: 320px;
  overflow: auto;
}
.picker-head {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  padding: var(--sp-2) var(--sp-2) var(--sp-1) var(--sp-3);
}
.create-row {
  color: var(--accent);
}
h4 {
  margin: 6px var(--sp-3) 2px;
  font-size: var(--fs-2xs);
  letter-spacing: var(--track-label);
  text-transform: uppercase;
  font-weight: 500;
  color: var(--faint);
}
ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
.row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px var(--sp-3);
  text-align: left;
  font-size: var(--fs-xs);
  color: var(--muted);
}
.row:hover:not(:disabled) {
  background: var(--hover);
  color: var(--text);
}
.row.current {
  color: var(--text);
}
.mark {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--run);
}
.label {
  flex: 1;
  min-width: 0;
  font-family: var(--mono);
}
.gone {
  flex-shrink: 0;
  font-size: var(--fs-2xs);
  color: var(--err);
}
.when {
  flex-shrink: 0;
  font-size: var(--fs-2xs);
  color: var(--faint);
}
.note {
  padding: 0 var(--sp-3) 4px;
}
</style>
