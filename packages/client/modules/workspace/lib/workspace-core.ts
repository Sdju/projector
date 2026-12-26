import { computed, ref, type ComputedRef } from "vue";
import {
  workspaceProfile,
  profileCapabilities,
  extendSidebarRegistry,
  type SidebarType,
  type WorkspaceCapability,
} from "../../workspace-api/index.ts";
import { useCommandScope } from "../../ui/commands/index.ts";
import { useSidebarResize } from "./sidebar-resize.ts";
import { useOpenFiles } from "./open-files.ts";
import { useWorkbenchLayout } from "./workbench-layout.ts";
import { registerAgentCommands } from "../../agent/index.ts";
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
import { useWorkspaceGit } from "./workspace-git.ts";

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
  const mobileNav = useMobileSurfaces(sidebarHidden);
  const resize = useSidebarResize(workspaceElement);
  const sidebar = ref<WorkspaceSidebarHandle>(),
    asidePanel = ref<WorkspaceSidebarHandle>();
  const editorCommands = useCommandScope(`editor:${props.projectId}`, () => ({
    surface: "editor",
    projectId: props.projectId,
  }));
  const zen = useWorkspaceZen(editorCommands);
  useSurfaceSwipe({
    workspace: workspaceElement,
    mobile: mobileNav.mobile,
    surface: mobileNav.mobileSurface,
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
  const git = useWorkspaceGit({
    projectId: () => props.projectId,
    enabled: capabilities.git,
  });
  function treeChanged() {
    revision.value++;
    void git.load();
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
    void git.load();
    sidebar.value?.refreshSearch();
  }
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
    showSidebar: mobileNav.showSidebar,
    onRevealAside: () => {
      if (asideVisible.value && asideRegistry.has("terminals")) showSection("terminals");
    },
    register: registerEditor,
  });
  const refreshSection = (id: string) =>
    !mobileNav.mobile.value && asideRegistry.has(id)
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
    mobile: mobileNav.mobile,
    enabled: () => rightPanelEnabled.value,
    override: rightPanelOverride,
    layout: workbench.layout,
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
    showSidebar: mobileNav.showSidebar,
    showAside,
    rightAvailable: () => asideShown.value,
    includeAsideOnLeft: () => mobileNav.mobile.value,
    canTransfer: () => asideShown.value && !asideBottom.value && !zen.zenMode.value,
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
  dockWorkspace.registerDelegate("elements", {
    component: DockElementsMenu,
    props: () => ({
      inbox: hasInbox(),
      sidebarItems: allSidebarItems.value,
      openSection: showSection,
    }),
  });
  const active = computed(() => tabs.value.find((file) => file.key === workbench.activeKey.value));
  const files = useOpenFiles({
    projectId: () => props.projectId,
    tabs,
    active: () => active.value,
    activeKey: () => workbench.activeKey.value,
    reveal: workbench.revealPanel,
    isDirty,
    saved: () => void git.load(),
    pending,
    tabTypes,
  });
  const { sidebarHosts, closeLinkedSection } = useLinkedTabSections({
    sections: linkedSections,
    activeKey: workbench.activeKey,
    section,
    asideSection,
    leftCollapsed: mobileNav.sidebarInvisible,
    rightCollapsed: asideHidden,
    sideOf: (id) => sidebarLayout.sideOf(id),
    hasSection: (id) => sections.value.has(id),
    revealTab: workbench.revealPanel,
    closeTab: (key) => files.closeTab(key),
    provideHost: true,
  });
  return {
    capabilities,
    commands: {
      editor: editorCommands,
      register: registerEditor,
    },
    git,
    tabs: {
      items: tabs,
      active,
      types: tabTypes,
      revision,
      treeChanged,
      entryDeleted,
    },
    files,
    workbench,
    lastSession,
    mobile: {
      active: mobileNav.mobile,
      surface: mobileNav.mobileSurface,
      menuOpen: mobileNav.mobileMenuOpen,
      sidebarOpen: mobileNav.mobileSidebarOpen,
      sidebarInvisible: mobileNav.sidebarInvisible,
    },
    zen: {
      active: zen.zenMode,
      shortcut: zen.shortcut,
    },
    panels: {
      sidebar,
      asidePanel,
      sidebarHidden,
      section,
      sections,
      leftSections: leftSidebarSections,
      rightSections,
      rightViews,
      layout: sidebarLayout,
      extraSections,
      linkedSections,
      sidebarHosts,
      hasInbox,
      showSection,
      refreshSection,
      openTree,
      openCommitTree,
      openSearch,
      openSection,
      restoreSections,
      closeSection,
      closeLinkedSection,
      resize,
      aside: {
        hidden: asideHidden,
        bottom: asideBottom,
        shown: asideShown,
        target: asideTarget,
        section: asideSection,
        registry: asideRegistry,
        override: rightPanelOverride,
      },
    },
  };
}
