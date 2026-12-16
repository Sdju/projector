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
  const {
    capabilities,
    tabTypes,
    editorCommands,
    registerEditor,
    mobile,
    mobileSurface,
    mobileMenuOpen,
    mobileSidebarOpen,
    sidebarHidden,
    tabs,
    files,
    openFile,
    openTab,
    saveFile,
    toggleFileSource,
    openTree,
    openCommitTree,
    openSection,
    showSection,
    sidebar,
    loadGit,
    overview,
    history,
    branches,
    section,
    asideSection,
    sidebarLayout,
    sections,
    extraSections,
    linkedSections,
    closeSection,
    closeLinkedSection,
    layout,
    restoringSession,
    activeKey,
    treeWidth,
    asideWidth,
    rightPanelOverride,
    lastSession,
    terminals,
    restoreSections,
    workbench,
    refreshSection,
    revision,
    fileOf,
    revealPanel,
    active,
  } = core;
  provideTabHost({
    projectId: props.projectId,
    openFile: (path, line) => void openFile(path, line),
    openTab,
    closeTab: (key) => void files.closeTab(key),
    openCommitDiff: (hash, path) => void files.openCommitFile(hash, path),
    openCommitTree,
    openCompareTree: (from, to) => openTree({ kind: "compare", from, to }),
    openPullFile: (number, path, head, pinned, base) => {
      // Opening a file must not replace the merge request preview tab that led to it.
      const pull = tabs.value.find(
        (tab) => tab.virtual === "pull" && Number(tab.params?.number) === number,
      );
      if (pull) pull.preview = false;
      void files.openPullFile(number, path, head, !pinned, base);
    },
    openSection,
    run: (command, args) => editorCommands.run(command, args),
    executeCommand: (command, args) => editorCommands.scope.executeCommand(command, args),
  });
  connectReviewWorkspace({
    projectId: props.projectId,
    register: registerEditor,
    run: (id, args) => editorCommands.scope.executeCommand(id, args),
    openTab,
    openFile: (path, from, to, staged) =>
      openFile(path, from, undefined, staged, { endLine: to, preview: false }),
  });
  const { tabActions, editorKeydown, editorFocus } = registerEditorCommands({
    projectId: props.projectId,
    editorCommands,
    register: registerEditor,
    tabs,
    active: () => active.value,
    activeKey: () => activeKey.value,
    fileOf,
    saveFile,
    reloadFromDisk: files.reloadFromDisk,
    keepMine: files.keepMine,
    openFile,
    openFileAt: (path, line, endLine, column, options) =>
      openFile(path, line, column, undefined, { endLine, ...options }),
    openTab,
    selectTab: (key) => revealPanel(key),
    onOpenTab: () => (mobileSidebarOpen.value = false),
    toggleFileSource,
    revealInTree: async (path, scope) => {
      const id = scope && !isLiveScope(scope) ? `tree:${fileScopeKey(scope)}` : "files";
      if (!sections.value.has(id)) return;
      showSection(id);
      await nextTick();
      sidebar.value?.reveal(path, id);
    },
    tabTypes,
  });
  registerPluginWorkspaceCommands({
    agentEnabled: capabilities.agent,
    tabTypes,
    registerEditor,
    openTab,
    showSection,
  });
  editorCommands.scope.activate();
  const docker = useDocker(props.projectId, {
    enabled: capabilities.docker,
    sidebar: () => showSection("docker"),
    open: () => openTab("docker"),
    terminal: async (session) => {
      await terminals.refresh();
      revealPanel(`terminal:${session.id}`);
    },
  });
  const runWorkspaceCommand = (id: string, args?: unknown) =>
    (id.startsWith("ide.docker.") ? docker.commands : editorCommands).run(id, args);
  const panelHosts = createPanelHosts();
  registerEditor(
    "ide.workbench.sidebar.refresh",
    "Обновить раздел боковой панели",
    () => refreshSection(section.value),
    () => true,
  );
  registerTreeCommands({
    projectId: props.projectId,
    capabilities,
    openTree,
    openSection: showSection,
    register: registerEditor,
  });
  registerSectionCloseCommand({
    register: registerEditor,
    temporary: extraSections,
    linked: linkedSections,
    closeTemporary: closeSection,
    closeLinked: closeLinkedSection,
  });
  registerEditor(
    "ide.workbench.sidebar.toggle",
    "Показать или скрыть боковую панель",
    () => {
      if (mobile.value) mobileSidebarOpen.value = !mobileSidebarOpen.value;
      else sidebarHidden.value = !sidebarHidden.value;
    },
    () => true,
  );
  useWorkspaceSession({
    persist: capabilities.persist,
    initialLayout: workbench.initialLayout,
    projectId: () => props.projectId,
    tabs,
    layout,
    restoringSession,
    activeKey,
    section,
    sections: sections.value,
    sectionExists: (id) => sections.value.has(id),
    extraSections,
    restoreSections,
    treeWidth,
    asideWidth,
    sidebarHidden,
    rightPanel: rightPanelOverride,
    launcher: lastSession,
    mobile,
    mobileSurface,
    terminals: capabilities.terminals,
    ensureTab: (id, params) => ensureTab(tabs, tabTypes, id, params),
    openFile,
    fileGeneration: files.generation,
    resetFiles: files.reset,
    openCommitFile: files.openCommitFile,
    openPullFile: files.openPullFile,
    resetGit: () => (overview.reset(), history.reset(), branches.reset()),
    reloadGit: () => void loadGit(),
  });
  registerMobileCommands({
    editorCommands,
    capabilities,
    surface: mobileSurface,
    menuOpen: mobileMenuOpen,
    mobile,
    activeKey,
    focusedPanel: () => workbench.focusedGroup.value?.active,
    restoringSession,
  });
  async function openQuickFile(
    path: string,
    line: number | undefined,
    column: number | undefined,
    scope: FileScope | undefined,
    beside: boolean,
  ) {
    const key = fileTabKey(path, { scope });
    const file = fileOf(key);
    if (line && file?.line === line && file?.column === column) {
      file.line = undefined;
      await nextTick();
    }
    await openFile(path, line, column, undefined, { scope, preview: !beside, beside });
    if (activeKey.value !== key) return;
    mobileSidebarOpen.value = false;
    if (mobile.value) mobileSurface.value = "editor";
  }
  const gitSync = useGitChangeSync({
    projectId: () => props.projectId,
    tabs,
    active: () => active.value,
    files,
    bumpRevision: () => revision.value++,
    refreshSearch: () => sidebar.value?.refreshSearch(),
  });
  const { refresh, entryMoved } = useWorkspaceRefresh({
    projectId: () => props.projectId,
    capabilities,
    tabs,
    layout,
    files,
    active: () => active.value,
    activeKey: () => activeKey.value,
    revision,
    section: computed(() =>
      sidebarLayout.sideOf("search") === "right" ? asideSection.value : section.value,
    ),
    searchPanel: () => sidebar.value,
    loadGit,
  });
  return {
    tabActions,
    editorKeydown,
    editorFocus,
    docker,
    runWorkspaceCommand,
    panelHosts,
    active,
    openQuickFile,
    gitSync,
    refresh,
    entryMoved,
  };
}
