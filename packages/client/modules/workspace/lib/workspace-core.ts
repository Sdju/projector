import { computed, ref, type ComputedRef } from "vue";
import {
  workspaceProfile,
  profileCapabilities,
  extendSidebarRegistry,
  type SidebarType,
  type WorkspaceCapability,
} from "../../workspace-api/index.ts";
import { useCommandScope } from "../../ui/commands/index.ts";
import { useGitOverview, useGitHistory, useGitBranches } from "../modules/git/index.ts";
import { useSidebarResize } from "./sidebar-resize.ts";
import { useOpenFiles } from "./open-files.ts";
import { useWorkbenchLayout } from "./workbench-layout.ts";
import { registerAgentCommands } from "../../agent/index.ts";
import { onAgentTurnEnd } from "../../agent-core/index.ts";
import { useTemporarySidebarSections } from "./temporary-sidebar-sections.ts";
import { useLinkedTabSections } from "./linked-tab-sections.ts";
import DockElementsMenu from "../ui/DockElementsMenu.vue";
import type { SidebarElementItem } from "./sidebar-elements.ts";
import { useDockWorkspace } from "./dock-commands.ts";
import type { DockTarget } from "../../dock/index.ts";
import type { OpenFile } from "../open-file.ts";
import type { FileScope } from "@ai-projector/core/modules/workspace/index.ts";
import { baseSidebarViews, sidebarSections, type SidebarViews } from "./sidebar-views.ts";
import { collectSidebarElements, useWorkspaceSidebarLayout } from "./sidebar-layout.ts";
import { useWorkspaceAsidePanel } from "./workspace-aside.ts";
import { provideLastSession } from "./session-launchers.ts";
import { useWorkspaceTabTypes, type TabViews } from "./tab-views.ts";
import { usePluginWorkspaceViews } from "./plugin-workspace.ts";
import { useRightPanelPreference } from "./right-panel.ts";
import { useMobileSurfaces } from "./mobile-surfaces.ts";
import { useSurfaceSwipe } from "./surface-swipe.ts";
import { registerProjectWidgetCommands } from "../../project-widgets/index.ts";
import { isLiveScope } from "@ai-projector/core/modules/workspace/index.ts";
import { useWorkspaceZen } from "./zen.ts";

export interface WorkspaceProps {
  projectId: string;
  projectSettingsDirty?: boolean;
  beforeCloseProjectSettings?: () => boolean | Promise<boolean>;
  saveProjectSettings?: () => void | Promise<void>;
  tabViews?: TabViews;
  sidebarViews?: SidebarViews;
  asideViews?: SidebarViews;
}

interface WorkspaceSidebarHandle {
  refreshSection(id?: string): Promise<void>;
  sectionRefreshing(id: string): boolean;
  panelTarget?: HTMLElement;
  reveal(path: string, id?: string): void;
  refreshSearch(): void;
  search(): void | Promise<void>;
  focusedFileScope(): FileScope | undefined;
}

export function useWorkspaceCore(
  props: WorkspaceProps,
  workspaceElement: ComputedRef<HTMLElement | undefined>,
) {
  const profile = workspaceProfile(props.projectId),
    capabilities = profileCapabilities(profile);
  const tabTypes = useWorkspaceTabTypes(profile, props.tabViews, {
    project: {
      dirty: () => !!props.projectSettingsDirty,
      beforeClose: () => props.beforeCloseProjectSettings?.(),
      save: () => props.saveProjectSettings?.(),
    },
  });
  const sidebarHidden = ref(false);
  const {
    mobile,
    mobileSurface,
    mobileMenuOpen,
    mobileSidebarOpen,
    sidebarInvisible,
    showSidebar,
  } = useMobileSurfaces(sidebarHidden);
  const { treeWidth, asideWidth, sizes, resizeTree, resizeTreeKey, resizeAside, resizeAsideKey } =
    useSidebarResize(workspaceElement);
  const sidebar = ref<WorkspaceSidebarHandle>(),
    asidePanel = ref<WorkspaceSidebarHandle>();
  const editorCommands = useCommandScope(`editor:${props.projectId}`, () => ({
    surface: "editor",
    projectId: props.projectId,
  }));
  const { zenMode, shortcut: zenShortcut } = useWorkspaceZen(editorCommands);
  useSurfaceSwipe({
    workspace: workspaceElement,
    mobile,
    surface: mobileSurface,
    terminals: () => capabilities.terminals,
    show: (surface) => editorCommands.run("ide.workbench.mobile.surface.show", { surface }),
  });
  const registerEditor = (
    id: string,
    title: string,
    run: (args?: unknown) => unknown,
    enabled: (args?: unknown) => boolean,
    requires?: WorkspaceCapability,
    meta?: { description?: string; arguments?: Record<string, string>; palette?: boolean },
  ) =>
    editorCommands.scope.registerCommand({
      id,
      title,
      ...meta,
      run,
      enabled: (args) => (!requires || capabilities[requires]) && enabled(args),
    });
  const hasInbox = () => sidebarSections(profile, capabilities).has("inbox");
  const dockWorkspace = useDockWorkspace(registerEditor, hasInbox);
  registerAgentCommands(registerEditor, props.projectId);
  registerProjectWidgetCommands(editorCommands.scope, () => props.projectId);
  function treeChanged() {
    revision.value++;
    void loadGit();
  }
  function entryDeleted(path: string) {
    files.invalidate();
    tabs.value = tabs.value.filter(
      (tab) =>
        tab.virtual ||
        tab.commit ||
        (tab.scope && !isLiveScope(tab.scope)) ||
        (tab.path !== path && !tab.path.startsWith(path + "/")),
    );
    revision.value++;
    void loadGit();
    sidebar.value?.refreshSearch();
  }
  const overview = useGitOverview(() => props.projectId);
  const history = useGitHistory(() => props.projectId);
  const branches = useGitBranches(() => props.projectId);
  const loadGit = () => (capabilities.git ? overview.load() : Promise.resolve());
  /** An answer of the agent may leave edits and commits: the Git panel reads them again. */
  const releaseAgentTurnEnd = onAgentTurnEnd(props.projectId, () => void loadGit());
  const section = ref("files"),
    {
      extraSections,
      openTree,
      openCommitTree,
      openSearch,
      restoreSections,
      closeSection,
      openSection,
    } = useTemporarySidebarSections(
      capabilities,
      (id) => showSection(id),
      (id, removed) => {
        if (removed?.group && sections.value.has(removed.group)) {
          if (section.value === id) section.value = removed.group;
          if (asideSection.value === id) asideSection.value = removed.group;
        } else if (
          section.value === id &&
          sidebarLayout.sideOf("git") === "left" &&
          capabilities.git
        )
          section.value = "git";
      },
    );
  const { override: rightPanelOverride, enabled: rightPanelEnabled } = useRightPanelPreference();
  const { pluginSidebarSections, mergedSidebarViews } = usePluginWorkspaceViews(props.sidebarViews);
  const lastSession = ref("shell");
  provideLastSession(lastSession);
  const linkedSections = ref<SidebarType[]>([]);
  const sections = computed(() =>
    extendSidebarRegistry(sidebarSections(profile, capabilities), () => [
      ...extraSections.value,
      ...linkedSections.value,
      ...pluginSidebarSections.value,
    ]),
  );
  const revision = ref(0);
  const isDirty = (file: OpenFile) =>
    file.virtual
      ? !!tabTypes.behaviorOf(file.virtual)?.dirty?.()
      : file.draft !== undefined && file.draft !== file.content;
  const tabs = ref<OpenFile[]>([]);
  const pending: { target?: DockTarget } = {};
  const workbench = useWorkbenchLayout({
    projectId: () => props.projectId,
    capabilities,
    layout: profile.layout,
    tabs,
    pending,
    isDirty,
    tabTypes,
    selectTab: (key) => files.selectTab(key),
    closeTab: (key) => files.closeTab(key),
    closeManyTabs: (ids) => files.closeManyTabs(ids),
    showSidebar,
    onRevealAside: () => {
      if (asideVisible.value && asideRegistry.has("terminals")) showSection("terminals");
    },
    register: registerEditor,
  });
  const {
    layout,
    restoringSession,
    terminals,
    fileOf,
    activeKey,
    revealPanel,
    layoutGroups,
    currentPreset,
    presetsAvailable,
  } = workbench;
  const refreshSection = (id: string) =>
    !mobile.value && asideRegistry.has(id)
      ? asidePanel.value?.refreshSection(id)
      : sidebar.value?.refreshSection(id);
  const {
    hidden: asideHidden,
    middle: asideBottom,
    shown: asideShown,
    visible: asideVisible,
    show: showAside,
    asideTarget,
    section: asideSection,
    registry: asideRegistry,
    views: asideViews,
  } = useWorkspaceAsidePanel({
    profile,
    capabilities,
    mobile,
    enabled: () => rightPanelEnabled.value,
    override: rightPanelOverride,
    layout,
    register: registerEditor,
    views: props.asideViews,
    addedSections: () => movedSections.value,
    refresh: (id = asideSection.value) => refreshSection(id),
  });
  const {
    layout: sidebarLayout,
    movedSections,
    leftSidebarSections,
    rightSections,
    showSection,
  } = useWorkspaceSidebarLayout({
    projectId: () => props.projectId,
    sections,
    asideRegistry,
    section,
    asideSection,
    showSidebar,
    showAside,
    rightAvailable: () => asideShown.value,
    includeAsideOnLeft: () => mobile.value,
    canTransfer: () => asideShown.value && !asideBottom.value && !zenMode.value,
    register: registerEditor,
  });
  const rightViews = computed(() => ({ ...mergedSidebarViews.value, ...asideViews.value }));
  const allSidebarItems = computed<SidebarElementItem[]>(() =>
    collectSidebarElements({
      sections: sections.value,
      asideRegistry,
      asideVisible: asideVisible.value,
      leftViews: { ...baseSidebarViews, ...mergedSidebarViews.value },
      asideViews: { ...baseSidebarViews, ...rightViews.value },
      projectSettings: capabilities.settings,
    }),
  );
  const releaseElementsDelegate = dockWorkspace.registerDelegate("elements", {
    component: DockElementsMenu,
    props: () => ({
      inbox: hasInbox(),
      sidebarItems: allSidebarItems.value,
      openSection: showSection,
    }),
  });
  const active = computed(() => tabs.value.find((file) => file.key === activeKey.value));
  const files = useOpenFiles({
    projectId: () => props.projectId,
    tabs,
    active: () => active.value,
    activeKey: () => activeKey.value,
    reveal: revealPanel,
    isDirty,
    saved: () => void loadGit(),
    pending,
    tabTypes,
  });
  const { loading, openFile, openTab, saveFile, toggleFileSource } = files;
  const { sidebarHosts, closeLinkedSection } = useLinkedTabSections({
    sections: linkedSections,
    activeKey,
    section,
    asideSection,
    leftCollapsed: sidebarInvisible,
    rightCollapsed: asideHidden,
    sideOf: (id) => sidebarLayout.sideOf(id),
    hasSection: (id) => sections.value.has(id),
    revealTab: revealPanel,
    closeTab: (key) => files.closeTab(key),
    provideHost: true,
  });
  return {
    profile,
    capabilities,
    tabTypes,
    sidebarHidden,
    mobile,
    mobileSurface,
    mobileMenuOpen,
    mobileSidebarOpen,
    sidebarInvisible,
    showSidebar,
    treeWidth,
    asideWidth,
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
    registerEditor,
    hasInbox,
    dockWorkspace,
    treeChanged,
    entryDeleted,
    overview,
    history,
    branches,
    loadGit,
    releaseAgentTurnEnd,
    section,
    extraSections,
    openTree,
    openCommitTree,
    openSearch,
    restoreSections,
    closeSection,
    openSection,
    rightPanelOverride,
    rightPanelEnabled,
    pluginSidebarSections,
    mergedSidebarViews,
    lastSession,
    linkedSections,
    sections,
    revision,
    isDirty,
    tabs,
    pending,
    workbench,
    layout,
    restoringSession,
    terminals,
    fileOf,
    activeKey,
    revealPanel,
    layoutGroups,
    currentPreset,
    presetsAvailable,
    refreshSection,
    asideHidden,
    asideBottom,
    asideShown,
    asideVisible,
    showAside,
    asideTarget,
    asideSection,
    asideRegistry,
    asideViews,
    sidebarLayout,
    movedSections,
    leftSidebarSections,
    rightSections,
    showSection,
    rightViews,
    allSidebarItems,
    releaseElementsDelegate,
    files,
    active,
    loading,
    openFile,
    openTab,
    saveFile,
    toggleFileSource,
    sidebarHosts,
    closeLinkedSection,
  };
}
