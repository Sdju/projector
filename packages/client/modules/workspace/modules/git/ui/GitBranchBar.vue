<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import { computed, ref, watch } from "vue";
import ContextMenu from "../../../../../common/ui/ContextMenu.vue";
import EntryDialog from "../../../../../common/ui/EntryDialog.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import type { ContextMenuItem } from "../../../../../common/ui/context-menu.ts";
import { type useCommandScope } from "../../../../../common/utilities/commands.ts";
import { notify, toastErrors } from "../../../../../common/utilities/notice.ts";
import { registerBranchCommands } from "../lib/branch-commands.ts";
import { registerSyncCommands } from "../lib/sync-commands.ts";
import {
  branchCreateCandidate,
  branchSyncText as syncText,
  primaryBranchAction,
  visibleBranchGroups,
} from "../lib/branch-bar.ts";
import type { GitBranchesState } from "../lib/git-branches.ts";
import GitBranchPicker from "./GitBranchPicker.vue";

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
const menu = ref<InstanceType<typeof ContextMenu>>();
const dialog = ref<InstanceType<typeof EntryDialog>>();
let submit: ((name: string) => Promise<void>) | undefined;

const current = computed(() => state.value.branches.find((branch) => branch.current));
const label = computed(() =>
  state.value.detached ? `HEAD · ${state.value.current}` : state.value.current,
);
const visible = computed(() => visibleBranchGroups(state.value.branches, filter.value));
const createCandidate = computed(() => branchCreateCandidate(state.value.branches, filter.value));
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
const primary = computed(() => primaryBranchAction(current.value, canSync.value));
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

watch(
  () => props.revision,
  () => void props.branches.load(),
  { immediate: true },
);
watch(open, (value) => {
  if (value) void props.branches.load();
  else filter.value = "";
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
    <GitBranchPicker
      v-if="open"
      v-model:filter="filter"
      :loading="loading"
      :error="error"
      :visible="visible"
      :create-candidate="createCandidate"
      :has-branches="state.branches.length > 0"
      :busy="busy"
      :commands="commands"
      @close="open = false"
      @context="context"
      @target="target = $event"
    />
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
</style>
