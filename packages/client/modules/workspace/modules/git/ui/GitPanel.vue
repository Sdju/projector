<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiScrollArea from "../../../../../common/ui/UiScrollArea.vue";
import { UiSidebarHeader } from "../../../../sidebar/index.ts";
import { computed, ref } from "vue";
import ContextMenu from "../../../../../common/ui/ContextMenu.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import type { ContextMenuItem } from "../../../../../common/ui/context-menu.ts";
import { toastErrors } from "../../../../../common/utilities/notice.ts";
import { useCommandScope } from "../../../../../common/utilities/commands.ts";
import type { GitOverviewState } from "../lib/git-overview.ts";
import type { GitBranchesState } from "../lib/git-branches.ts";
import type { GitHistoryState } from "../lib/git-history.ts";
import { registerChangeCommands } from "../lib/change-commands.ts";
import { useGitReview } from "../lib/git-review.ts";
import { useGitPanelLayout } from "../lib/git-panel-layout.ts";
import { registerGitPanelCommands } from "../lib/git-panel-commands.ts";
import GitWorktrees from "./GitWorktrees.vue";
import GitBranchBar from "./GitBranchBar.vue";
import GitCommitBox from "./GitCommitBox.vue";
import GitSplitter from "./GitSplitter.vue";
import GitChangesTree from "./GitChangesTree.vue";
import GitHistory from "./GitHistory.vue";
import GitReviewActions from "./GitReviewActions.vue";
import GitReviewSummary from "./GitReviewSummary.vue";

const props = defineProps<{
  projectId: string;
  overview: GitOverviewState;
  history: GitHistoryState;
  branches: GitBranchesState;
  /** Файл активной вкладки: подсвечивается в списке изменений. */
  selected?: { path: string; staged?: boolean };
  /** Сохраняет открытые файлы и ждёт записи перед изменением Git; бросает ошибку при неудаче. */
  prepare: (action: string, paths: string[]) => Promise<void>;
  /** Сбрасывает незавершённое открытие файла: ответ Git устарел для него. */
  invalidate: () => void;
  /** Приводит вкладки и дерево в соответствие с новым состоянием Git. */
  applied: (action: string, paths: string[]) => Promise<void>;
  /** Показывает путь в дереве файлов проекта. */
  reveal: (path: string) => void;
}>();
const emit = defineEmits<{
  open: [path: string, staged?: boolean, pinned?: boolean];
  openCommit: [hash: string];
  openCommitTree: [hash: string];
  openCommitDiff: [hash: string, path: string, pinned?: boolean];
}>();

const { commentCount } = useGitReview();
const { git, error: gitError, loading: gitLoading, load } = props.overview;
toastErrors(() => gitError.value, { label: "Обновить", run: () => void load() });
const gitBusy = ref(false);
/** Свёрнутые блоки изменений: ключ группы — `staged` или `changed`. */
const collapsedGroups = ref(new Set<string>());
const gitMenu = ref<InstanceType<typeof ContextMenu>>();
const gitTarget = ref({ path: "", staged: false });
const {
  gitProvider,
  writable,
  snapshots,
  historyOpen,
  historyHeight,
  treesOpen,
  treesAvailable,
  treesHeight,
  historyStyle,
} = useGitPanelLayout(props);
const stack = ref<HTMLElement>();
const treesZone = ref<HTMLElement>();
const historyZone = ref<HTMLElement>();
const branchOpen = ref(false);
const branchTarget = ref("");
const commitTarget = ref({ hash: "", path: "" });
const gitCommands = useCommandScope(`git:${props.projectId}`, () => ({
  surface: "git",
  projectId: props.projectId,
  path: gitTarget.value.path,
  staged: gitTarget.value.staged,
  busy: gitBusy.value,
  commit: commitTarget.value.hash,
  commitPath: commitTarget.value.path,
  historyOpen: historyOpen.value,
  branch: branchTarget.value,
  branchesOpen: branchOpen.value,
}));
const { gitChange, stagedChanges, workingChanges } = registerChangeCommands({
  commands: gitCommands,
  overview: props.overview,
  target: gitTarget,
  busy: gitBusy,
  prepare: props.prepare,
  invalidate: props.invalidate,
  applied: props.applied,
  open: (path, staged, pinned) => emit("open", path, staged, pinned),
  reveal: (path) => props.reveal(path),
});
registerGitPanelCommands({
  commands: gitCommands,
  overview: props.overview,
  writable,
  busy: gitBusy,
  collapsedGroups,
  historyOpen,
  historyHeight,
  treesOpen,
  treesHeight,
  invalidate: props.invalidate,
  applied: props.applied,
});
const gitMenuItems = computed<ContextMenuItem[]>(() => {
  const args = gitTarget.value;
  const file = !!gitChange(args);
  return [
    ...(file
      ? [gitCommands.item("ide.git.openDiff", args), gitCommands.item("ide.git.openFile", args)]
      : []),
    gitCommands.item("ide.git.reveal", args),
    gitCommands.item(args.staged ? "ide.git.unstage" : "ide.git.stage", args, { separator: true }),
    ...(!args.staged ? [gitCommands.item("ide.git.discard", args, { danger: true })] : []),
  ];
});
function gitContext(event: MouseEvent | KeyboardEvent, path: string, staged: boolean) {
  gitTarget.value = { path, staged };
  gitCommands.scope.activate();
  void gitMenu.value?.open(event);
}

const visibleGroups = computed(() =>
  [
    { label: "Staged", rows: stagedChanges.value, staged: true },
    { label: "Changed", rows: workingChanges.value, staged: false },
  ].filter((group) => group.rows.length > 0),
);

defineExpose({
  refresh: () => (gitBusy.value ? undefined : load()),
  refreshing: gitLoading,
});
</script>

<template>
  <UiScrollArea
    class="side-content git-panel"
    @focusin="gitCommands.scope.activate()"
    @keydown="gitCommands.keydown($event)"
  >
    <UiSidebarHeader title="Git" :count="git.available ? git.changes.length : undefined">
      <template #actions>
        <GitReviewActions
          :writable="writable"
          :available="git.available"
          :changes-count="git.changes.length"
        />
      </template>
    </UiSidebarHeader>
    <GitBranchBar
      v-if="git.available && writable"
      v-model:open="branchOpen"
      v-model:target="branchTarget"
      :branches="branches"
      :commands="gitCommands"
      :revision="overview.gutterRevision.value"
      :prepare="prepare"
      :applied="applied"
      :reload="load"
    />
    <GitCommitBox
      v-if="git.available && writable && git.changes.length"
      :project-id="projectId"
      :overview="overview"
      :branches="branches"
      :commands="gitCommands"
      :busy="gitBusy"
      :prepare="prepare"
      :invalidate="invalidate"
      :applied="applied"
    />
    <GitReviewSummary :writable="writable" :available="git.available" />
    <div v-if="!gitLoading && !gitError && !git.available" class="git-empty">
      <p class="notice">В этой папке нет Git-репозитория.</p>
      <UiButton
        v-if="writable"
        size="sm"
        :busy="gitBusy"
        data-command="ide.git.init"
        @click="gitCommands.run('ide.git.init')"
      >
        Инициализировать Git
      </UiButton>
    </div>
    <div v-if="git.available" ref="stack" class="git-stack">
      <div v-if="writable" class="changes-zone">
        <p v-if="!gitLoading && !gitError && !git.changes.length" class="notice">Нет изменений.</p>
        <template v-for="group in visibleGroups" :key="group.label">
          <div class="git-group">
            <button
              class="group-toggle"
              :aria-expanded="!collapsedGroups.has(group.staged ? 'staged' : 'changed')"
              data-command="ide.git.group.toggle"
              @click="gitCommands.run('ide.git.group.toggle', { staged: group.staged })"
            >
              <ProjectorIcon
                name="chevron-right"
                class="chevron"
                :class="{ open: !collapsedGroups.has(group.staged ? 'staged' : 'changed') }"
                aria-hidden="true"
              />
              <h3>
                {{ group.label }} <span v-if="group.rows.length">{{ group.rows.length }}</span>
              </h3>
            </button>
            <UiButton
              v-if="group.rows.length"
              shape="icon"
              size="sm"
              :disabled="
                !gitCommands.scope.describe(group.staged ? 'ide.git.unstage' : 'ide.git.stage', {
                  path: '',
                })?.enabled
              "
              :title="group.staged ? 'Убрать всё из Staged' : 'Отметить всё Staged'"
              :aria-label="group.staged ? 'Убрать всё из Staged' : 'Отметить всё Staged'"
              :data-command="group.staged ? 'ide.git.unstage' : 'ide.git.stage'"
              @click="
                gitCommands.run(group.staged ? 'ide.git.unstage' : 'ide.git.stage', {
                  path: '',
                  staged: group.staged,
                })
              "
            >
              <ProjectorIcon name="minus" v-if="group.staged" aria-hidden="true" /><ProjectorIcon
                name="plus"
                v-else
                aria-hidden="true"
              />
            </UiButton>
          </div>
          <GitChangesTree
            v-if="group.rows.length"
            v-show="!collapsedGroups.has(group.staged ? 'staged' : 'changed')"
            :key="`${projectId}:${group.staged}`"
            :changes="group.rows"
            :staged="group.staged"
            :project-id="projectId"
            :disabled="gitBusy"
            :can-toggle="
              (path) =>
                !!gitCommands.scope.describe(group.staged ? 'ide.git.unstage' : 'ide.git.stage', {
                  path,
                })?.enabled
            "
            :selected="selected?.staged === group.staged ? selected.path : ''"
            :comment-count="(path) => commentCount(path, group.staged)"
            @change="
              gitCommands.run(group.staged ? 'ide.git.unstage' : 'ide.git.stage', {
                path: $event,
                staged: group.staged,
              })
            "
            @target="gitTarget = { path: $event, staged: group.staged }"
            @open="
              (path, pinned) =>
                gitCommands.run('ide.git.openDiff', { path, staged: group.staged, pinned })
            "
            @context="(event, path) => gitContext(event, path, group.staged)"
          />
        </template>
      </div>
      <GitSplitter
        v-if="writable && treesOpen && treesAvailable"
        worktrees
        :target="treesZone"
        :stack="stack"
        :sibling="historyZone"
        @resize="treesHeight = $event"
        @collapse="treesOpen = false"
        @reset="gitCommands.run('ide.git.worktrees.resize')"
      />
      <div
        v-if="writable"
        ref="treesZone"
        class="trees-zone"
        :class="{ expanded: treesOpen, empty: !treesAvailable }"
        :style="{
          flex: treesOpen && treesHeight ? '0 1 ' + treesHeight + 'px' : '0 0 auto',
          maxHeight: treesOpen && !treesHeight ? '35%' : undefined,
        }"
      >
        <GitWorktrees
          v-model:open="treesOpen"
          :project-id="projectId"
          :commands="gitCommands"
          :revision="overview.gutterRevision.value"
          @available="treesAvailable = $event"
        />
      </div>
      <GitSplitter
        v-if="historyOpen && writable"
        :sibling="treesZone"
        :target="historyZone"
        :stack="stack"
        @resize="historyHeight = $event"
        @collapse="historyOpen = false"
        @reset="gitCommands.run('ide.git.history.resize')"
      />
      <div
        ref="historyZone"
        class="history-zone"
        :class="{ expanded: historyOpen && writable }"
        :style="historyStyle"
      >
        <GitHistory
          v-model:open="historyOpen"
          v-model:target="commitTarget"
          :project-id="projectId"
          :history="history"
          :all-branches="gitProvider?.allBranches !== false"
          :snapshots="snapshots"
          :commands="gitCommands"
          :revision="overview.gutterRevision.value"
          @open-commit="emit('openCommit', $event)"
          @open-tree="emit('openCommitTree', $event)"
          @open-diff="(hash, path, pinned) => emit('openCommitDiff', hash, path, pinned)"
          @open-file="emit('open', $event)"
        />
      </div>
    </div>
    <ContextMenu ref="gitMenu" :items="gitMenuItems" label="Действия Git" />
  </UiScrollArea>
</template>

<style scoped>
/* Изменения, рабочие деревья и история прокручиваются независимо. */
.side-content.git-panel {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.git-stack {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.changes-zone {
  flex: 1 0 min(96px, 30%);
  min-height: 0;
  overflow: auto;
}
.trees-zone,
.history-zone {
  min-height: 26px;
  overflow: auto;
}
.trees-zone.empty {
  display: none;
}
.git-stack .expanded {
  min-height: clamp(26px, 22%, 92px);
}
.git-group {
  display: flex;
  align-items: center;
  padding: 6px var(--sp-3) 2px var(--sp-3);
}
.git-group h3 {
  padding: 0;
}
.group-toggle {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 4px;
  text-align: left;
  padding: 2px 0;
}
.chevron {
  width: 12px;
  height: 12px;
  color: var(--faint);
}
.chevron.open {
  transform: rotate(90deg);
}
.git-empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--sp-1);
  padding-bottom: var(--sp-2);
}
.git-empty .btn {
  margin-left: var(--sp-3);
}
.notice {
  padding: var(--sp-2) var(--sp-3);
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
}
h3 {
  padding: 10px 12px 4px;
  margin: 0;
  font-size: var(--fs-2xs);
  letter-spacing: var(--track-label);
  text-transform: uppercase;
  font-weight: 500;
  color: var(--muted);
}
h3 span {
  margin-left: 6px;
  color: var(--faint);
}
</style>
