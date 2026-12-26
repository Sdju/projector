import { computed, nextTick } from "vue";
import {
  fileScopeKey,
  isLiveScope,
  type FileScope,
} from "@ai-projector/core/modules/workspace/index.ts";
import { connectReviewWorkspace } from "../modules/review/index.ts";
import { useDocker } from "../../docker/index.ts";
import { registerEditorCommands } from "./editor-commands.ts";
import { registerPluginWorkspaceCommands } from "./plugin-workspace.ts";
import { createPanelHosts } from "../panel-hosts.ts";
import { registerTreeCommands } from "./tree-commands.ts";
import { registerSectionCloseCommand } from "./temporary-sidebar-sections.ts";
import { provideTabHost } from "./tab-views.ts";
import { useWorkspaceSession } from "./workspace-session.ts";
import { ensureTab } from "./service-tabs.ts";
import { registerMobileCommands } from "./mobile-surfaces.ts";
import { fileTabKey } from "../open-file.ts";
import { useGitChangeSync } from "./git-change-sync.ts";
import { useWorkspaceRefresh } from "./workspace-refresh.ts";
import type { useWorkspaceCore, WorkspaceProps } from "./workspace-core.ts";

export function useWorkspaceWiring(
  props: WorkspaceProps,
  core: ReturnType<typeof useWorkspaceCore>,
) {
  const { capabilities, commands, git, tabs, files, workbench, panels, mobile, lastSession } = core;
  provideTabHost({
    projectId: props.projectId,
    openFile: (path, line) => void files.openFile(path, line),
    openTab: files.openTab,
    closeTab: (key) => void files.closeTab(key),
    openCommitDiff: (hash, path) => void files.openCommitFile(hash, path),
    openCommitTree: panels.openCommitTree,
    openCompareTree: (from, to) => panels.openTree({ kind: "compare", from, to }),
    openPullFile: (number, path, head, pinned, base) => {
      // Opening a file must not replace the merge request preview tab that led to it.
      const pull = tabs.items.value.find(
        (tab) => tab.virtual === "pull" && Number(tab.params?.number) === number,
      );
      if (pull) pull.preview = false;
      void files.openPullFile(number, path, head, !pinned, base);
    },
    openSection: panels.openSection,
    run: (command, args) => commands.editor.run(command, args),
    executeCommand: (command, args) => commands.editor.scope.executeCommand(command, args),
  });
  connectReviewWorkspace({
    projectId: props.projectId,
    register: commands.register,
    run: (id, args) => commands.editor.scope.executeCommand(id, args),
    openTab: files.openTab,
    openFile: (path, from, to, staged) =>
      files.openFile(path, from, undefined, staged, { endLine: to, preview: false }),
  });
  const { tabActions, editorKeydown, editorFocus } = registerEditorCommands({
    projectId: props.projectId,
    editorCommands: commands.editor,
    register: commands.register,
    tabs: tabs.items,
    active: () => tabs.active.value,
    activeKey: () => workbench.activeKey.value,
    fileOf: workbench.fileOf,
    saveFile: files.saveFile,
    reloadFromDisk: files.reloadFromDisk,
    keepMine: files.keepMine,
    openFile: files.openFile,
    openFileAt: (path, line, endLine, column, options) =>
      files.openFile(path, line, column, undefined, { endLine, ...options }),
    openTab: files.openTab,
    selectTab: (key) => workbench.revealPanel(key),
    onOpenTab: () => (mobile.sidebarOpen.value = false),
    toggleFileSource: files.toggleFileSource,
    revealInTree: async (path, scope) => {
      const id = scope && !isLiveScope(scope) ? `tree:${fileScopeKey(scope)}` : "files";
      if (!panels.sections.value.has(id)) return;
      panels.showSection(id);
      await nextTick();
      panels.sidebar.value?.reveal(path, id);
    },
    tabTypes: tabs.types,
  });
  registerPluginWorkspaceCommands({
    agentEnabled: capabilities.agent,
    tabTypes: tabs.types,
    registerEditor: commands.register,
    openTab: files.openTab,
    showSection: panels.showSection,
  });
  commands.editor.scope.activate();
  const docker = useDocker(props.projectId, {
    enabled: capabilities.docker,
    sidebar: () => panels.showSection("docker"),
    open: () => files.openTab("docker"),
    terminal: async (session) => {
      await workbench.terminals.refresh();
      workbench.revealPanel(`terminal:${session.id}`);
    },
  });
  const runWorkspaceCommand = (id: string, args?: unknown) =>
    (id.startsWith("ide.docker.") ? docker.commands : commands.editor).run(id, args);
  const panelHosts = createPanelHosts();
  commands.register(
    "ide.workbench.sidebar.refresh",
    "Обновить раздел боковой панели",
    () => panels.refreshSection(panels.section.value),
    () => true,
  );
  registerTreeCommands({
    projectId: props.projectId,
    capabilities,
    openTree: panels.openTree,
    openSection: panels.showSection,
    register: commands.register,
  });
  registerSectionCloseCommand({
    register: commands.register,
    temporary: panels.extraSections,
    linked: panels.linkedSections,
    closeTemporary: panels.closeSection,
    closeLinked: panels.closeLinkedSection,
  });
  commands.register(
    "ide.workbench.sidebar.toggle",
    "Показать или скрыть боковую панель",
    () => {
      if (mobile.active.value) mobile.sidebarOpen.value = !mobile.sidebarOpen.value;
      else panels.sidebarHidden.value = !panels.sidebarHidden.value;
    },
    () => true,
  );
  useWorkspaceSession({
    persist: capabilities.persist,
    initialLayout: workbench.initialLayout,
    projectId: () => props.projectId,
    tabs: tabs.items,
    layout: workbench.layout,
    restoringSession: workbench.restoringSession,
    activeKey: workbench.activeKey,
    section: panels.section,
    sections: panels.sections.value,
    sectionExists: (id) => panels.sections.value.has(id),
    extraSections: panels.extraSections,
    restoreSections: panels.restoreSections,
    treeWidth: panels.resize.treeWidth,
    asideWidth: panels.resize.asideWidth,
    sidebarHidden: panels.sidebarHidden,
    rightPanel: panels.aside.override,
    launcher: lastSession,
    mobile: mobile.active,
    mobileSurface: mobile.surface,
    terminals: capabilities.terminals,
    ensureTab: (id, params) => ensureTab(tabs.items, tabs.types, id, params),
    openFile: files.openFile,
    fileGeneration: files.generation,
    resetFiles: files.reset,
    openCommitFile: files.openCommitFile,
    openPullFile: files.openPullFile,
    resetGit: git.reset,
    reloadGit: () => void git.load(),
  });
  registerMobileCommands({
    editorCommands: commands.editor,
    capabilities,
    surface: mobile.surface,
    menuOpen: mobile.menuOpen,
    mobile: mobile.active,
    activeKey: workbench.activeKey,
    focusedPanel: () => workbench.focusedGroup.value?.active,
    restoringSession: workbench.restoringSession,
  });
  async function openQuickFile(
    path: string,
    line: number | undefined,
    column: number | undefined,
    scope: FileScope | undefined,
    beside: boolean,
  ) {
    const key = fileTabKey(path, { scope });
    const file = workbench.fileOf(key);
    if (line && file?.line === line && file?.column === column) {
      file.line = undefined;
      await nextTick();
    }
    await files.openFile(path, line, column, undefined, { scope, preview: !beside, beside });
    if (workbench.activeKey.value !== key) return;
    mobile.sidebarOpen.value = false;
    if (mobile.active.value) mobile.surface.value = "editor";
  }
  const gitSync = useGitChangeSync({
    projectId: () => props.projectId,
    tabs: tabs.items,
    active: () => tabs.active.value,
    files,
    bumpRevision: () => tabs.revision.value++,
    refreshSearch: () => panels.sidebar.value?.refreshSearch(),
  });
  const { refresh, entryMoved } = useWorkspaceRefresh({
    projectId: () => props.projectId,
    capabilities,
    tabs: tabs.items,
    layout: workbench.layout,
    files,
    active: () => tabs.active.value,
    activeKey: () => workbench.activeKey.value,
    revision: tabs.revision,
    section: computed(() =>
      panels.layout.sideOf("search") === "right"
        ? panels.aside.section.value
        : panels.section.value,
    ),
    searchPanel: () => panels.sidebar.value,
    loadGit: git.load,
  });
  return {
    tabActions,
    editorKeydown,
    editorFocus,
    docker,
    runWorkspaceCommand,
    panelHosts,
    openQuickFile,
    gitSync,
    refresh,
    entryMoved,
  };
}
