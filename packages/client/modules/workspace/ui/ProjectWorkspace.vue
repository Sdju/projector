<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import WorkspaceFrame from "./WorkspaceFrame.vue";
import WorkbenchToolbar from "./WorkbenchToolbar.vue";
import QuickOpenDialog from "./QuickOpenDialog.vue";
import MobileSurfaces from "./MobileSurfaces.vue";
import MobileDockSheet from "./MobileDockSheet.vue";
import WorkspaceSidebar from "./WorkspaceSidebar.vue";
import WorkbenchDock from "./WorkbenchDock.vue";
import StatusBar from "./StatusBar.vue";
import DockWidgets from "./DockWidgets.vue";
import { TerminalCloseDialog } from "../../terminal/index.ts";
import type { TabViews } from "../lib/tab-views.ts";
import type { SidebarViews } from "../lib/sidebar-views.ts";
import { useProjectWorkspace } from "../lib/project-workspace.ts";

const props = defineProps<{
  projectId: string;
  projectSettingsDirty?: boolean;
  beforeCloseProjectSettings?: () => boolean | Promise<boolean>;
  saveProjectSettings?: () => void | Promise<void>;
  tabViews?: TabViews;
  sidebarViews?: SidebarViews;
  asideViews?: SidebarViews;
}>();
const frame = ref<InstanceType<typeof WorkspaceFrame>>();
const workspaceElement = computed(() => frame.value?.element);
const {
  capabilities,
  mobile,
  mobileSurface,
  mobileMenuOpen,
  mobileSidebarOpen,
  sidebarInvisible,
  sizes,
  resizeTree,
  resizeTreeKey,
  resizeAside,
  resizeAsideKey,
  sidebar,
  asidePanel,
  editorCommands,
  zenMode,
  zenShortcut,
  hasInbox,
  overview,
  history,
  branches,
  section,
  openCommitTree,
  openSearch,
  openSection,
  sections,
  rightViews,
  asideTarget,
  revision,
  tabs,
  workbench,
  restoringSession,
  terminals,
  layoutGroups,
  currentPreset,
  presetsAvailable,
  asideHidden,
  asideBottom,
  asideShown,
  asideSection,
  asideRegistry,
  sidebarLayout,
  leftSidebarSections,
  rightSections,
  releaseElementsDelegate,
  releaseAgentTurnEnd,
  files,
  loading,
  openFile,
  openTab,
  sidebarHosts,
  tabActions,
  editorKeydown,
  editorFocus,
  runWorkspaceCommand,
  panelHosts,
  active,
  openQuickFile,
  gitSync,
  refresh,
  treeChanged,
  entryDeleted,
  entryMoved,
} = useProjectWorkspace(props, workspaceElement);
defineExpose({ openFile, refresh, openTab, openSection });
onBeforeUnmount(() => (releaseElementsDelegate(), releaseAgentTurnEnd(), overview.cancel()));
</script>

<template>
  <QuickOpenDialog
    :project-id="projectId"
    :commands="editorCommands"
    :active="active"
    :restoring="restoringSession"
    :focused-tree-scope="() => sidebar?.focusedFileScope() ?? asidePanel?.focusedFileScope()"
    :mobile="mobile"
    :open-file="openQuickFile"
  />
  <WorkspaceFrame
    ref="frame"
    :sidebar-invisible="sidebarInvisible"
    :aside-shown="asideShown"
    :aside-hidden="asideHidden"
    :aside-bottom="asideBottom"
    :zen="zenMode"
    :mobile="mobile"
    :mobile-surface="mobileSurface"
    :mobile-sidebar-open="mobileSidebarOpen"
    :sizes="sizes"
    @tree-pointer="resizeTree"
    @tree-key="resizeTreeKey"
    @aside-pointer="resizeAside"
    @aside-key="resizeAsideKey"
    @close-sidebar="editorCommands.run('ide.workbench.sidebar.toggle')"
  >
    <template #toolbar>
      <Teleport to="#header-tools" defer>
        <WorkbenchToolbar
          :project-id="projectId"
          :capabilities="capabilities"
          :mobile="mobile"
          :sidebar-hidden="sidebarInvisible"
          :terminals-busy="terminals.busy.value"
          :terminals-error="terminals.error.value"
          :layout-groups="layoutGroups"
          :preset="currentPreset"
          :presets-available="presetsAvailable"
          :inbox="hasInbox()"
          @command="(id, args) => editorCommands.run(id, args)"
        >
          <template v-if="$slots['project-run']" #project-run><slot name="project-run" /></template>
          <template v-if="$slots['project-repository']" #project-repository
            ><slot name="project-repository"
          /></template>
          <template #terminal-status><slot name="terminal-status" /></template>
        </WorkbenchToolbar>
      </Teleport>
    </template>
    <template #sidebar>
      <WorkspaceSidebar
        ref="sidebar"
        v-model:section="section"
        :inert="zenMode"
        :project-id="projectId"
        :capabilities="capabilities"
        :sections="leftSidebarSections"
        :layout="sidebarLayout"
        :owned-sections="mobile ? leftSidebarSections : sections"
        :opposite-target="asidePanel?.panelTarget"
        :opposite-section="asideSection"
        :views="rightViews"
        :external-refreshing="
          !mobile && asideRegistry.has(section) && asidePanel?.sectionRefreshing(section)
        "
        :hidden="sidebarInvisible"
        :rail="!mobile"
        :active="active"
        :revision="revision"
        :overview="overview"
        :history="history"
        :branches="branches"
        :files="files"
        :git-sync="gitSync"
        :sidebar-hosts="sidebarHosts"
        :execute-command="(id, args) => editorCommands.scope.executeCommand(id, args)"
        @command="runWorkspaceCommand"
        @navigate="mobileSidebarOpen = false"
        @open-commit-tree="openCommitTree"
        @open-search="openSearch"
        @refresh="refresh"
        @changed="treeChanged"
        @deleted="entryDeleted"
        @moved="entryMoved"
      />
    </template>
    <template #aside>
      <WorkspaceSidebar
        ref="asidePanel"
        class="aside"
        :inert="zenMode"
        v-model:section="asideSection"
        side="right"
        :project-id="projectId"
        :capabilities="capabilities"
        :sections="rightSections"
        :layout="sidebarLayout"
        :owned-sections="asideRegistry"
        :opposite-target="sidebar?.panelTarget"
        :opposite-section="section"
        :views="rightViews"
        :external-refreshing="
          !asideRegistry.has(asideSection) && sidebar?.sectionRefreshing(asideSection)
        "
        :hidden="asideHidden"
        :rail="!asideBottom"
        :active="active"
        :revision="revision"
        :overview="overview"
        :history="history"
        :branches="branches"
        :files="files"
        :git-sync="gitSync"
        :sidebar-hosts="sidebarHosts"
        :execute-command="(id, args) => editorCommands.scope.executeCommand(id, args)"
        toggle-command="ide.workbench.aside.toggle"
        refresh-command="ide.workbench.aside.refresh"
        :close-command="
          asideRegistry.has(asideSection)
            ? 'ide.workbench.aside.section.close'
            : 'ide.workbench.section.close'
        "
        @command="runWorkspaceCommand"
        @open-commit-tree="openCommitTree"
        @open-search="openSearch"
        @refresh="refresh"
        @changed="treeChanged"
        @deleted="entryDeleted"
        @moved="entryMoved"
      />
    </template>
    <template #dock>
      <section
        class="dock-pane"
        :inert="mobile && mobileSidebarOpen && !zenMode"
        aria-label="Блоки редактора и терминалов"
        @focusin="editorFocus"
        @keydown.capture="editorKeydown"
      >
        <UiLoader v-if="loading" class="loading">читаю файл…</UiLoader>
        <WorkbenchDock
          :project-id="projectId"
          :workbench="workbench"
          :mobile="mobile"
          :mobile-surface="mobileSurface"
          :zen="zenMode"
          :aside="asideShown && !zenMode"
          :aside-target="asideTarget"
          :files="files"
          :tab-actions="tabActions"
          :panel-hosts="panelHosts"
          :gutter-revision="overview.gutterRevision.value"
          :tabs="tabs"
          :terminals-busy="terminals.busy.value"
          :agent="capabilities.agent"
          @command="(id, args) => editorCommands.run(id, args)"
        />
      </section>
    </template>
    <MobileSurfaces
      v-if="mobile"
      v-show="!zenMode"
      :inert="zenMode"
      :terminals="capabilities.terminals"
      :surface="mobileSurface"
      :menu-open="mobileMenuOpen"
      :inbox="hasInbox()"
      @command="(id, args) => editorCommands.run(id, args)"
    />
    <MobileDockSheet
      v-if="mobile && !zenMode"
      v-model:open="mobileMenuOpen"
      :inbox="hasInbox()"
      @command="(id, args) => editorCommands.run(id, args)"
    />
    <TerminalCloseDialog
      :session="terminals.pendingClose.value"
      :busy="terminals.busy.value"
      @cancel="terminals.cancelClose"
      @confirm="terminals.confirmClose"
    />
    <StatusBar
      v-if="!mobile"
      v-show="!zenMode"
      :inert="zenMode"
      :inbox="hasInbox()"
      class="workspace-status"
      @command="(id, args) => editorCommands.run(id, args)"
    />
    <DockWidgets :inbox="hasInbox()" :mobile="mobile" @command="runWorkspaceCommand" />
    <UiButton
      v-if="zenMode"
      shape="icon"
      size="sm"
      class="zen-exit"
      :title="`Выйти из режима Zen (${zenShortcut ? `${zenShortcut} · ` : ''}Esc)`"
      aria-label="Выйти из режима Zen"
      data-command="ide.workbench.zen.toggle"
      @click="editorCommands.run('ide.workbench.zen.toggle', { on: false })"
    >
      <ProjectorIcon name="minimize-2" aria-hidden="true" />
    </UiButton>
  </WorkspaceFrame>
</template>

<style scoped>
.loading {
  position: absolute;
  top: 4px;
  right: 14px;
  z-index: var(--z-sticky);
  background: var(--bg-2);
  padding: 6px var(--sp-3);
  color: var(--muted);
}
</style>
