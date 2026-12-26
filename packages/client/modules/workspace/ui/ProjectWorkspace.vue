<script setup lang="ts">
import { computed, ref } from "vue";
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiLoader } from "../../ui/UiLoader/index.ts";
import { UiButton } from "../../ui/UiButton/index.ts";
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
import { useWorkspaceCore } from "../lib/workspace-core.ts";
import { useWorkspaceWiring } from "../lib/workspace-wiring.ts";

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
const core = useWorkspaceCore(props, workspaceElement);
const wiring = useWorkspaceWiring(props, core);
const { capabilities, commands, files, tabs, workbench, panels, mobile, zen } = core;
const { sidebar, asidePanel } = panels;
const git = { ...core.git, sync: wiring.gitSync };
defineExpose({
  openFile: files.openFile,
  refresh: wiring.refresh,
  openTab: files.openTab,
  openSection: panels.openSection,
});
</script>

<template>
  <QuickOpenDialog
    :project-id="projectId"
    :commands="commands.editor"
    :active="tabs.active.value"
    :restoring="workbench.restoringSession.value"
    :focused-tree-scope="() => sidebar?.focusedFileScope() ?? asidePanel?.focusedFileScope()"
    :mobile="mobile.active.value"
    :open-file="wiring.openQuickFile"
  />
  <WorkspaceFrame
    ref="frame"
    :sidebar-invisible="mobile.sidebarInvisible.value"
    :aside-shown="panels.aside.shown.value"
    :aside-hidden="panels.aside.hidden.value"
    :aside-bottom="panels.aside.bottom.value"
    :zen="zen.active.value"
    :mobile="mobile.active.value"
    :mobile-surface="mobile.surface.value"
    :mobile-sidebar-open="mobile.sidebarOpen.value"
    :sizes="panels.resize.sizes.value"
    @tree-pointer="panels.resize.resizeTree"
    @tree-key="panels.resize.resizeTreeKey"
    @aside-pointer="panels.resize.resizeAside"
    @aside-key="panels.resize.resizeAsideKey"
    @close-sidebar="commands.editor.run('ide.workbench.sidebar.toggle')"
  >
    <template #toolbar>
      <Teleport to="#header-tools" defer>
        <WorkbenchToolbar
          :project-id="projectId"
          :capabilities="capabilities"
          :mobile="mobile.active.value"
          :sidebar-hidden="mobile.sidebarInvisible.value"
          :terminals-busy="workbench.terminals.busy.value"
          :terminals-error="workbench.terminals.error.value"
          :layout-groups="workbench.layoutGroups.value"
          :preset="workbench.currentPreset.value"
          :presets-available="workbench.presetsAvailable.value"
          :inbox="panels.hasInbox()"
          @command="(id, args) => commands.editor.run(id, args)"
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
        v-model:section="panels.section.value"
        :inert="zen.active.value"
        :project-id="projectId"
        :capabilities="capabilities"
        :sections="panels.leftSections.value"
        :layout="panels.layout"
        :owned-sections="mobile.active.value ? panels.leftSections.value : panels.sections.value"
        :opposite-target="asidePanel?.panelTarget"
        :opposite-section="panels.aside.section.value"
        :views="panels.rightViews.value"
        :external-refreshing="
          !mobile.active.value &&
          panels.aside.registry.has(panels.section.value) &&
          asidePanel?.sectionRefreshing(panels.section.value)
        "
        :hidden="mobile.sidebarInvisible.value"
        :rail="!mobile.active.value"
        :active="tabs.active.value"
        :revision="tabs.revision.value"
        :git="git"
        :files="files"
        :sidebar-hosts="panels.sidebarHosts"
        :execute-command="(id, args) => commands.editor.scope.executeCommand(id, args)"
        @command="wiring.runWorkspaceCommand"
        @navigate="mobile.sidebarOpen.value = false"
        @open-commit-tree="panels.openCommitTree"
        @open-search="panels.openSearch"
        @refresh="wiring.refresh"
        @changed="tabs.treeChanged"
        @deleted="tabs.entryDeleted"
        @moved="wiring.entryMoved"
      />
    </template>
    <template #aside>
      <WorkspaceSidebar
        ref="asidePanel"
        class="aside"
        :inert="zen.active.value"
        v-model:section="panels.aside.section.value"
        side="right"
        :project-id="projectId"
        :capabilities="capabilities"
        :sections="panels.rightSections"
        :layout="panels.layout"
        :owned-sections="panels.aside.registry"
        :opposite-target="sidebar?.panelTarget"
        :opposite-section="panels.section.value"
        :views="panels.rightViews.value"
        :external-refreshing="
          !panels.aside.registry.has(panels.aside.section.value) &&
          sidebar?.sectionRefreshing(panels.aside.section.value)
        "
        :hidden="panels.aside.hidden.value"
        :rail="!panels.aside.bottom.value"
        :active="tabs.active.value"
        :revision="tabs.revision.value"
        :git="git"
        :files="files"
        :sidebar-hosts="panels.sidebarHosts"
        :execute-command="(id, args) => commands.editor.scope.executeCommand(id, args)"
        toggle-command="ide.workbench.aside.toggle"
        refresh-command="ide.workbench.aside.refresh"
        :close-command="
          panels.aside.registry.has(panels.aside.section.value)
            ? 'ide.workbench.aside.section.close'
            : 'ide.workbench.section.close'
        "
        @command="wiring.runWorkspaceCommand"
        @open-commit-tree="panels.openCommitTree"
        @open-search="panels.openSearch"
        @refresh="wiring.refresh"
        @changed="tabs.treeChanged"
        @deleted="tabs.entryDeleted"
        @moved="wiring.entryMoved"
      />
    </template>
    <template #dock>
      <section
        class="dock-pane"
        :inert="mobile.active.value && mobile.sidebarOpen.value && !zen.active.value"
        aria-label="Блоки редактора и терминалов"
        @focusin="wiring.editorFocus"
        @keydown.capture="wiring.editorKeydown"
      >
        <UiLoader v-if="files.loading.value" class="loading">читаю файл…</UiLoader>
        <WorkbenchDock
          :project-id="projectId"
          :workbench="workbench"
          :mobile="mobile.active.value"
          :mobile-surface="mobile.surface.value"
          :zen="zen.active.value"
          :aside="panels.aside.shown.value && !zen.active.value"
          :aside-target="panels.aside.target.value"
          :files="files"
          :tab-actions="wiring.tabActions"
          :panel-hosts="wiring.panelHosts"
          :gutter-revision="git.overview.gutterRevision.value"
          :tabs="tabs.items.value"
          :terminals-busy="workbench.terminals.busy.value"
          :agent="capabilities.agent"
          @command="(id, args) => commands.editor.run(id, args)"
        />
      </section>
    </template>
    <MobileSurfaces
      v-if="mobile.active.value"
      v-show="!zen.active.value"
      :inert="zen.active.value"
      :terminals="capabilities.terminals"
      :surface="mobile.surface.value"
      :menu-open="mobile.menuOpen.value"
      :inbox="panels.hasInbox()"
      @command="(id, args) => commands.editor.run(id, args)"
    />
    <MobileDockSheet
      v-if="mobile.active.value && !zen.active.value"
      v-model:open="mobile.menuOpen.value"
      :inbox="panels.hasInbox()"
      @command="(id, args) => commands.editor.run(id, args)"
    />
    <TerminalCloseDialog
      :session="workbench.terminals.pendingClose.value"
      :busy="workbench.terminals.busy.value"
      @cancel="workbench.terminals.cancelClose"
      @confirm="workbench.terminals.confirmClose"
    />
    <StatusBar
      v-if="!mobile.active.value"
      v-show="!zen.active.value"
      :inert="zen.active.value"
      :inbox="panels.hasInbox()"
      class="workspace-status"
      @command="(id, args) => commands.editor.run(id, args)"
    />
    <DockWidgets
      :inbox="panels.hasInbox()"
      :mobile="mobile.active.value"
      @command="wiring.runWorkspaceCommand"
    />
    <UiButton
      v-if="zen.active.value"
      shape="icon"
      size="sm"
      class="zen-exit"
      :title="`Выйти из режима Zen (${zen.shortcut.value ? `${zen.shortcut.value} · ` : ''}Esc)`"
      aria-label="Выйти из режима Zen"
      data-command="ide.workbench.zen.toggle"
      @click="commands.editor.run('ide.workbench.zen.toggle', { on: false })"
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
