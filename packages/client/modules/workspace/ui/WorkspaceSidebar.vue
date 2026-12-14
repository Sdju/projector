<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { computed, shallowReactive, ref } from "vue";
import type { SidebarRegistry, WorkspaceCapabilities } from "../../workspace-api/index.ts";
import type { GitBranchesState, GitHistoryState, GitOverviewState } from "../modules/git/index.ts";
import type { useGitChangeSync } from "../lib/git-change-sync.ts";
import type { useOpenFiles } from "../lib/open-files.ts";
import type { OpenFile } from "../open-file.ts";
import type { FileScope } from "@ai-projector/core/modules/workspace/index.ts";
import { baseSidebarViews, type SidebarHost, type SidebarViews } from "../lib/sidebar-views.ts";
import type { PanelHosts } from "../panel-hosts.ts";
import type { SidebarLayout, SidebarSide } from "../lib/sidebar-layout.ts";
import SidebarTabs from "./SidebarTabs.vue";
import SidebarSection from "./SidebarSection.vue";
import UiSpinner from "../../../common/ui/UiSpinner.vue";

type SidebarPanel = {
  refresh?: () => unknown;
  reveal?: (path: string) => void;
  search?: () => unknown;
  refreshing?: boolean;
};

/** Боковая панель проекта: переключатель разделов и панель выбранного раздела. */
const props = defineProps<{
  projectId: string;
  capabilities: Readonly<WorkspaceCapabilities>;
  sections: SidebarRegistry;
  layout: SidebarLayout;
  /** Sections owned (mounted) by this sidebar; moved sections teleport to the opposite panel. */
  ownedSections?: SidebarRegistry;
  oppositeTarget?: HTMLElement;
  oppositeSection?: string;
  externalRefreshing?: boolean;
  hidden: boolean;
  active?: OpenFile;
  revision: number;
  overview: GitOverviewState;
  history: GitHistoryState;
  branches: GitBranchesState;
  files: ReturnType<typeof useOpenFiles>;
  gitSync: ReturnType<typeof useGitChangeSync>;
  /** Хосты телепорта для динамических секций, связанных с вкладками. */
  sidebarHosts?: PanelHosts;
  /** Panels of the sections the embedding page owns. */
  views?: SidebarViews;
  /** Awaits commands in the editor scope; plugin panels receive the real result. */
  executeCommand?: (id: string, args?: unknown) => Promise<unknown>;
  /** Разделы — вертикальная полоса-остров слева; иначе вкладки сверху панели (мобильный вид). */
  rail?: boolean;
  /** Сторона рабочей области: полоса и панель разворачиваются зеркально. */
  side?: SidebarSide;
  /** Команда, сворачивающая и раскрывающая панель с полосы разделов. */
  toggleCommand?: string;
  /** Команда кнопки обновления раздела. */
  refreshCommand?: string;
  /** Команда закрытия временного раздела. */
  closeCommand?: string;
}>();
const section = defineModel<string>("section", { required: true });
const emit = defineEmits<{
  command: [id: string, args?: unknown];
  refresh: [];
  navigate: [];
  changed: [];
  deleted: [path: string];
  moved: [source: string, destination: string];
  openCommitTree: [hash: string];
  openSearch: [scope: FileScope];
}>();
const views = computed<SidebarViews>(() => ({ ...baseSidebarViews, ...props.views }));
const panels = shallowReactive(new Map<string, SidebarPanel>());
const localRefreshing = shallowReactive(new Set<string>());
const panelTarget = ref<HTMLElement>();
const side = computed(() => props.side ?? "left");
const host: SidebarHost = {
  get projectId() {
    return props.projectId;
  },
  get active() {
    return props.active;
  },
  get revision() {
    return props.revision;
  },
  get overview() {
    return props.overview;
  },
  get history() {
    return props.history;
  },
  get branches() {
    return props.branches;
  },
  get files() {
    return props.files;
  },
  get gitSync() {
    return props.gitSync;
  },
  get sidebarHosts() {
    return props.sidebarHosts;
  },
  openFile(...args) {
    const result = props.files.openFile(...args);
    emit("navigate");
    return result;
  },
  openTab(id, params, options) {
    props.files.openTab(id, params, options);
    emit("navigate");
  },
  navigated: () => emit("navigate"),
  openCommitTree: (hash) => emit("openCommitTree", hash),
  openSearch: (scope) => emit("openSearch", scope),
  openPullFile: (number, path, head, pinned, base) =>
    props.files.openPullFile(number, path, head, !pinned, base),
  command: (id, args) => emit("command", id, args),
  executeCommand: (id, args) =>
    props.executeCommand
      ? props.executeCommand(id, args)
      : Promise.resolve().then(() => emit("command", id, args)),
  refreshWorkspace: () => emit("refresh"),
  changed: () => emit("changed"),
  deleted: (path) => emit("deleted", path),
  moved: (source, destination) => emit("moved", source, destination),
};
const items = computed(() => {
  const result: Array<{
    id: string;
    title: string;
    icon: SidebarViews[string]["icon"];
    command?: string;
    badge: number;
    group?: string;
    kind: string;
    closable?: boolean;
    utility?: boolean;
  }> = [];
  for (const type of props.sections.list()) {
    const kind = type.kind ?? type.id;
    const view = views.value[kind];
    if (!view || props.layout.sideOf(type.id) !== side.value) continue;
    result.push({
      id: type.id,
      title: type.title,
      icon: type.icon ?? view.icon,
      command: type.command,
      badge: view.badge?.(host) ?? 0,
      group: type.group && props.sections.has(type.group) ? type.group : undefined,
      kind,
      closable: type.closable,
      utility: type.utility,
    });
  }
  return result;
});
const viewOf = (id: string) => {
  const type = (props.ownedSections ?? props.sections).get(id) ?? props.sections.get(id);
  return views.value[type?.kind ?? id];
};
const activeType = computed(() => props.sections.get(section.value));
const activeView = computed(() => {
  const type = activeType.value;
  return type ? views.value[type.kind ?? type.id] : undefined;
});
const setPanel = (id: string, panel: unknown) =>
  panel ? panels.set(id, panel as SidebarPanel) : panels.delete(id);
const sectionRefreshing = (id: string) => localRefreshing.has(id) || !!panels.get(id)?.refreshing;
const refreshing = computed(() => props.externalRefreshing || sectionRefreshing(section.value));
const refreshCommandId = computed(() => props.refreshCommand ?? "ide.workbench.sidebar.refresh");
const mountedSections = computed(() =>
  (props.ownedSections ?? props.sections).list().flatMap((type) => {
    const view = viewOf(type.id);
    return view ? [{ type, view }] : [];
  }),
);
const goesOpposite = (id: string) => props.layout.sideOf(id) !== side.value;
const oppositeRefreshCommand = computed(() =>
  side.value === "left" ? "ide.workbench.aside.refresh" : "ide.workbench.sidebar.refresh",
);
async function refresh(id = section.value) {
  if (localRefreshing.has(id)) return;
  const view = viewOf(id);
  const result = view?.refresh ? view.refresh(host, panels.get(id)) : emit("refresh");
  if (result && typeof result === "object" && "then" in result) {
    localRefreshing.add(id);
    try {
      await result;
    } finally {
      localRefreshing.delete(id);
    }
  }
}
/** Как в WebStorm: клик по активному разделу сворачивает панель, клик при свёрнутой — раскрывает. */
function select(id: string) {
  if (!props.rail) {
    section.value = id;
    return;
  }
  if (props.hidden || section.value === id)
    emit("command", props.toggleCommand ?? "ide.workbench.sidebar.toggle");
  section.value = id;
}

defineExpose({
  refreshSection: refresh,
  sectionRefreshing,
  panelTarget,
  reveal: (path: string, id = "files") =>
    (panels.get(id)?.reveal as (path: string) => void)?.(path),
  refreshSearch: () => panels.get("search")?.refresh?.(),
  search: () => (panels.get("search")?.search as () => void | Promise<void>)?.(),
  focusedFileScope: (): FileScope | undefined => {
    if (!panelTarget.value?.contains(document.activeElement)) return;
    const id = section.value;
    if (id === "files" || id === "search") return { kind: "live" };
    return props.sections.get(id)?.params?.scope as FileScope | undefined;
  },
});
</script>

<template>
  <aside
    v-show="rail || !hidden"
    class="sidebar"
    :class="{ 'with-rail': rail, 'side-right': side === 'right', 'theme-panel': !rail }"
    :aria-label="side === 'right' ? 'Дополнительные панели' : 'Обзор проекта'"
  >
    <SidebarTabs
      :section="section"
      :side="side"
      :layout="layout"
      :items="items"
      :vertical="rail"
      :collapsed="rail && hidden"
      :refreshing="refreshing"
      :refresh-command="refreshCommandId"
      :project-settings="side !== 'right' && capabilities.settings"
      :label="side === 'right' ? 'Дополнительные панели' : 'Разделы проекта'"
      :scope-id="side === 'right' ? 'aside-sections' : 'sidebar-sections'"
      @update:section="select"
      @command="(id, args) => emit('command', id, args)"
    />
    <div v-show="!rail || !hidden" ref="panelTarget" class="panel" :class="{ 'theme-panel': rail }">
      <div v-if="activeType?.closable && activeType.kind !== 'tab-sidebar'" class="panel-head">
        <ProjectorIcon
          v-if="activeView"
          :name="activeType.icon ?? activeView.icon"
          class="panel-head-icon"
          aria-hidden="true"
        />
        <span class="panel-head-text">
          <span v-if="rail || !activeType.source" class="panel-head-title">{{
            activeType.title
          }}</span>
          <span v-if="activeType.source" class="panel-head-source">{{ activeType.source }}</span>
        </span>
        <button
          v-if="!rail"
          class="panel-head-close"
          :title="`Закрыть «${activeType.title}»`"
          :aria-label="`Закрыть «${activeType.title}»`"
          :data-command="closeCommand ?? 'ide.workbench.section.close'"
          @click="emit('command', closeCommand ?? 'ide.workbench.section.close', { section })"
        >
          <ProjectorIcon name="x" aria-hidden="true" />
        </button>
      </div>
      <button
        v-if="rail && activeType?.closable && activeType.kind !== 'tab-sidebar'"
        class="panel-close"
        title="Закрыть раздел"
        aria-label="Закрыть раздел"
        :data-command="closeCommand ?? 'ide.workbench.section.close'"
        @click="emit('command', closeCommand ?? 'ide.workbench.section.close', { section })"
      >
        <ProjectorIcon name="x" aria-hidden="true" />
      </button>
      <button
        v-if="rail && !activeView?.refreshGutter"
        class="panel-refresh"
        :class="{ busy: refreshing }"
        title="Обновить раздел"
        :aria-label="refreshing ? 'Обновление раздела' : 'Обновить раздел'"
        :aria-busy="refreshing || undefined"
        :disabled="refreshing || undefined"
        :data-command="refreshCommandId"
        @click="emit('command', refreshCommandId)"
      >
        <UiSpinner v-if="refreshing" />
        <ProjectorIcon name="rotate-cw" v-else aria-hidden="true" />
      </button>
      <Teleport
        v-for="{ type, view } in mountedSections"
        :key="type.id"
        :to="oppositeTarget ?? panelTarget"
        :disabled="!goesOpposite(type.id) || !oppositeTarget"
      >
        <SidebarSection
          :type="type"
          :view="view"
          :host="host"
          :selected="
            goesOpposite(type.id)
              ? !!oppositeTarget && oppositeSection === type.id
              : section === type.id
          "
          :refreshing="sectionRefreshing(type.id)"
          :refresh-command="goesOpposite(type.id) ? oppositeRefreshCommand : refreshCommandId"
          @panel="setPanel(type.id, $event)"
          @refresh="
            emit('command', goesOpposite(type.id) ? oppositeRefreshCommand : refreshCommandId, {
              section: type.id,
            })
          "
        />
      </Teleport>
    </div>
  </aside>
</template>

<style scoped>
.sidebar {
  grid-column: 1;
  grid-row: 3;
  position: relative;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--theme-panel-background, var(--bg));
}
/* Правая панель зеркалит левую: полоса разделов уходит к правому краю окна */
.sidebar.side-right.with-rail {
  flex-direction: row-reverse;
}
/* Рядом с полосой разделов: полоса — отдельный остров, панель — второй */
.sidebar.with-rail {
  flex-direction: row;
  gap: var(--island-gap);
  overflow: visible;
  border: 0;
  background: none;
}
.panel {
  display: contents;
}
.with-rail .panel {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--theme-panel-background, var(--bg));
}
/* Источник временного раздела: не даёт перепутать снимок с рабочим деревом */
.panel-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-shrink: 0;
  min-height: 40px;
  padding: var(--sp-1) var(--sp-2) var(--sp-1) var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.with-rail .panel-head {
  padding-right: calc(var(--sp-3) + 56px);
}
.panel-head-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--muted);
}
.panel-head-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  line-height: 1.25;
}
.panel-head-title,
.panel-head-source {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.panel-head-title {
  color: var(--text);
  font: 600 var(--fs-xs) var(--sans);
}
.panel-head-source {
  color: var(--muted);
  font: var(--fs-2xs) var(--mono);
}
.panel-head-close {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  margin-left: auto;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-3);
  color: var(--muted);
}
.panel-head-close:hover {
  color: var(--text);
  background: var(--bg-4);
}
.panel-head-close svg {
  width: 14px;
  height: 14px;
}
/* Как в VS Code: кнопка обновления скрыта и проступает в правом верхнем углу при наведении на остров */
.panel-refresh {
  position: absolute;
  top: var(--sp-1);
  right: var(--sp-3);
  z-index: var(--z-sticky);
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-3);
  color: var(--muted);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--t-fast);
}
.panel-close {
  position: absolute;
  top: var(--sp-1);
  right: calc(var(--sp-3) + 28px);
  z-index: var(--z-sticky);
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-3);
  color: var(--muted);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--t-fast);
}
.panel-refresh svg,
.panel-close svg {
  width: 13px;
  height: 13px;
}
.with-rail .panel:hover .panel-refresh,
.with-rail .panel:focus-within .panel-refresh,
.with-rail .panel .panel-refresh.busy,
.with-rail .panel:hover .panel-close,
.with-rail .panel:focus-within .panel-close {
  opacity: 1;
  pointer-events: auto;
}
.panel-refresh:disabled {
  opacity: 1;
  color: var(--muted);
}
.panel-refresh:hover,
.panel-close:hover {
  color: var(--text);
  background: var(--bg-4);
}
@media (max-width: 700px), (max-width: 1050px) and (max-height: 500px) and (pointer: coarse) {
  .sidebar {
    grid-column: 1;
    grid-row: 3;
    z-index: 3;
    width: 100%;
  }
}
</style>
