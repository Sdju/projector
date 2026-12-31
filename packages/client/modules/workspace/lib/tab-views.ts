import { canvasViews } from "./canvas-views.ts";
import {
  inject,
  onBeforeUnmount,
  provide,
  shallowReactive,
  watchEffect,
  type Component,
  type InjectionKey,
} from "vue";
import {
  ciTabParams,
  createTabRegistry,
  type SidebarType,
  type TabBehavior,
  type TabParams,
  type TabRegistry,
  type WorkspaceProfile,
} from "../../workspace-api/index.ts";
import { baseTabTypes } from "./virtual-tabs.ts";
import type { OpenFile } from "../open-file.ts";
import { KeybindingsEditor } from "../../ide/index.ts";
import { AnalyticsSettings } from "../../analytics/index.ts";
import { LanInfoPanel } from "../../network/index.ts";
import { DockerPanel } from "../../docker/index.ts";
import {
  AgentChat,
  AgentJobTab,
  AgentTaskTab,
  roleFromParam,
  useAgent,
} from "../../agent/index.ts";
import { newId } from "../../../common/utilities/new-id.ts";
import {
  SETUP_ASSIST_PROMPT,
  StartTab,
  type OnboardingChatTarget,
} from "../../onboarding/index.ts";
import { clientAgents } from "../../agents-integration/catalog/index.ts";
import { BrowserPanel } from "../../browser/index.ts";
import { JobView, PipelineView } from "../modules/pipelines/index.ts";
import { EntryInfoTab } from "../modules/tree/index.ts";
import {
  CommitOverview,
  DiscussionView,
  IssueView,
  PullRequestView,
  ReleaseView,
} from "../modules/viewers/index.ts";
import { ReviewTab } from "../modules/review/index.ts";
import { PluginContributionMount, pluginTabKind, runtimeTabs } from "../../plugin-runtime/index.ts";
import { MediaPanel } from "../../media/index.ts";
import { workflowTabViews } from "./workflow-tab-views.ts";
import { AgentTrajectoryTab } from "../../agent-trajectory/index.ts";
import { botGroupTabViews } from "./bot-group-tab-views.ts";

/** How a tab kind is drawn; the owner of the kind supplies it, the workspace only mounts it. */
export interface TabView {
  component: Component;
  /** Props and event listeners (`onOpen`...) of the view, built from the tab and the host. */
  props?: (tab: OpenFile, host: TabHost) => Record<string, unknown>;
  /** The view handles keyboard itself: editor shortcuts do not fire inside it. */
  ownKeys?: boolean;
  /** The view holds state (a chat, an unsaved form): it stays mounted and moves between docks. */
  keepAlive?: boolean;
  /** The panel pads and scrolls its content. */
  scroll?: boolean;
}
export type TabViews = Record<string, TabView>;

/** A chat tab names itself after its session unless the opener pinned a title (a fork, history). */
const chatTitle = (tab: OpenFile) =>
  tab.params?.title ? {} : { onTitle: (title: string) => (tab.path = title) };

/** A chat tab of one external agent: its own conversation, history and approvals. */
const agentChat = (backend?: string): TabView => ({
  component: AgentChat,
  keepAlive: true,
  props: (tab, host) => ({
    projectId: tab.params?.global === "1" ? "" : host.projectId,
    backend: backend ?? tab.params?.backend,
    chatId: tab.params?.chatId,
    worktree: tab.params?.worktree,
    role: roleFromParam(tab.params?.role),
    ...chatTitle(tab),
  }),
});

/** What a view may ask of the workspace that shows it. */
export interface TabHost {
  projectId: string;
  openFile(path: string, line?: number): void;
  openTab(id: string, params?: TabParams, options?: { preview?: boolean }): void;
  closeTab?(key: string): void;
  openCommitDiff(hash: string, path: string): void;
  openCommitTree(hash: string): void;
  /** Opens the changed files of two snapshots in a sidebar section. */
  openCompareTree(from: string, to: string): void;
  /** Opens a changed file of a merge request as a read-only base → head tab. */
  openPullFile(number: number, path: string, head?: string, pinned?: boolean, base?: string): void;
  /** Adds a temporary sidebar section (a merge request tree, a pipeline panel). */
  openSection(type: SidebarType): void;
  /** Runs an editor command of this workspace (a button of a view is a command too). */
  run(command: string, args?: unknown): void;
  /** Awaits a command of the editor scope; plugin views get its real result and errors. */
  executeCommand?(command: string, args?: unknown): Promise<unknown>;
}

function pullTabView(provider?: "GitLab"): TabView {
  return {
    component: PullRequestView,
    keepAlive: true,
    props: (tab, host) => ({
      projectId: host.projectId,
      number: tab.params?.number,
      ...(provider === "GitLab" ? { host: provider, short: "MR", noun: "merge request" } : {}),
      onOpen: host.openFile,
      onOpenSection: host.openSection,
      onOpenPullFile: host.openPullFile,
      onOpenJob: (job: { id: number; title: string }) =>
        host.openTab("job", ciTabParams(job), { preview: false }),
      onOpenPipeline: (pipeline: { id: number; title?: string }) =>
        host.openTab("pipeline", ciTabParams(pipeline), { preview: false }),
    }),
  };
}

function releaseTabView(provider?: "GitHub" | "GitLab"): TabView {
  return {
    component: ReleaseView,
    keepAlive: true,
    props: (tab, host) => ({
      projectId: host.projectId,
      tag: typeof tab.params?.tag === "string" ? tab.params.tag : "",
      host: provider,
    }),
  };
}

export function integrationTabViews(provider: "GitHub" | "GitLab"): TabViews {
  const ciProps = (tab: OpenFile, host: TabHost) => ({
    projectId: host.projectId,
    id: tab.params?.id,
    number: tab.params?.number,
    host: provider,
    onOpenFile: (file: { path: string; line?: number }) => host.openFile(file.path, file.line),
  });
  return {
    ...(provider === "GitLab" ? { pull: pullTabView(provider) } : {}),
    pipeline: {
      component: PipelineView,
      keepAlive: true,
      props: (tab, host) => ({
        ...ciProps(tab, host),
        onOpenJob: (job: { id: number; title: string }, pinned?: boolean) =>
          host.openTab("job", ciTabParams(job), { preview: !pinned }),
        ...(provider === "GitHub"
          ? {
              onOpenPull: (pull: { number: number }) =>
                host.openTab("pull", pull, { preview: false }),
            }
          : {}),
      }),
    },
    job: { component: JobView, keepAlive: true, props: ciProps },
    release: releaseTabView(provider),
  };
}

/** Base views of a workspace; agent chats come from the catalog registered before mounting. */
export function baseTabViews(): TabViews {
  return {
    start: {
      component: StartTab,
      keepAlive: true,
      scroll: true,
      ownKeys: true,
      props: (tab, host) => ({
        projectId: host.projectId,
        onCompleted: (target: OnboardingChatTarget) => {
          host.closeTab?.(tab.key);
          const chatId = newId();
          const backend = target.kind === "external" ? target.backend : "projector";
          const agent = useAgent(host.projectId, undefined, { backend, chatId });
          if (!agent.draft.value.trim() && !agent.turns.value.length) {
            agent.draft.value = SETUP_ASSIST_PROMPT;
          }
          if (target.kind === "external") {
            host.openTab(target.program, { backend: target.backend, chatId }, { preview: false });
          } else {
            host.openTab("agent", { chatId }, { preview: false });
          }
        },
        onSkipped: () => {
          host.closeTab?.(tab.key);
        },
        onOpenSettings: () => {
          host.run("ide.workbench.settings.open");
        },
      }),
    },
    keybindings: { component: KeybindingsEditor, ownKeys: true, keepAlive: true },
    media: {
      component: MediaPanel,
      keepAlive: true,
      scroll: true,
      props: (_tab, host) => ({ projectId: host.projectId }),
    },
    ...workflowTabViews(),
    ...canvasViews,
    analytics: { component: AnalyticsSettings, keepAlive: true, scroll: true },
    network: { component: LanInfoPanel, ownKeys: true, keepAlive: true },
    docker: { component: DockerPanel, keepAlive: true },
    "entry-info": {
      component: EntryInfoTab,
      keepAlive: true,
      props: (tab, host) => ({
        projectId: host.projectId,
        path: typeof tab.params?.path === "string" ? tab.params.path : "",
        directory: typeof tab.params?.directory === "boolean" ? tab.params.directory : undefined,
      }),
    },
    browser: {
      component: BrowserPanel,
      keepAlive: true,
      ownKeys: true,
      props: (tab, host) => ({
        projectId: host.projectId,
        url: tab.params?.url,
        onNavigate: (url: string, title: string) => {
          tab.params = { ...tab.params, url, title };
          if (title) tab.path = title;
        },
      }),
    },
    agent: agentChat(),
    "agent-task": {
      component: AgentTaskTab,
      keepAlive: true,
      props: (tab, host) => ({
        projectId: host.projectId,
        chat: tab.params?.chat,
        task: tab.params?.task,
      }),
    },
    "agent-job": {
      component: AgentJobTab,
      keepAlive: true,
      props: (tab, host) => ({
        projectId: host.projectId,
        job: tab.params?.job,
        onOpenFile: host.openFile,
        onTitle: (title: string) => {
          tab.path = title;
        },
      }),
    },
    trajectory: {
      component: AgentTrajectoryTab,
      keepAlive: true,
      props: (tab, host) => ({
        id: typeof tab.params?.id === "string" ? tab.params.id : "",
        onTitle: (title: string) => {
          tab.path = title;
          tab.params = { ...tab.params, title };
        },
        onOpenFile: (path: string) => host.openFile(path),
      }),
    },
    ...botGroupTabViews,
    ...Object.fromEntries(
      clientAgents()
        .filter((agent) => !agent.builtin)
        .map((agent) => [agent.program, agentChat(agent.backend)]),
    ),
    issue: {
      component: IssueView,
      keepAlive: true,
      props: (tab, host) => ({
        projectId: host.projectId,
        number: tab.params?.number,
        onOpen: host.openFile,
      }),
    },
    pull: pullTabView(),
    discussion: {
      component: DiscussionView,
      keepAlive: true,
      props: (tab, host) => ({
        projectId: host.projectId,
        number: tab.params?.number,
        onOpen: host.openFile,
      }),
    },
    release: releaseTabView(),
    review: {
      component: ReviewTab,
      keepAlive: true,
      scroll: true,
      props: (_tab, host) => ({
        projectId: host.projectId,
        run: (id: string, args?: unknown) => host.run(id, args),
      }),
    },
    commit: {
      component: CommitOverview,
      keepAlive: true,
      props: (tab, host) => ({
        projectId: host.projectId,
        hash: tab.params?.hash,
        onOpenCommit: (hash: string) => host.openTab("commit", { hash }),
        onOpenDiff: host.openCommitDiff,
        onOpenTree: host.openCommitTree,
        onOpenCompare: host.openCompareTree,
        onSubject: (text: string) => (tab.content = text),
      }),
    },
  };
}

/** Runtime views of plugin tabs; they are comounted by id and disposed when the tab closes. */
export function pluginTabViews(): TabViews {
  return Object.fromEntries(
    runtimeTabs.value.map((contribution) => [
      pluginTabKind(contribution.packageName, contribution.declaration.id),
      {
        component: PluginContributionMount,
        keepAlive: true,
        props: (tab, host) => ({
          kind: "tab",
          instance: contribution.instance,
          plugin: contribution.packageName,
          contributionId: contribution.declaration.id,
          projectId: host.projectId,
          params: tab.params,
          onCommand: (id: string, args?: unknown) =>
            host.executeCommand?.(id, args) ?? Promise.resolve().then(() => host.run(id, args)),
          onOpenFile: (path: string, options?: { line?: number; column?: number }) =>
            host.openFile(path, options?.line),
          onOpenTab: (id: string, params?: TabParams) => host.openTab(id, params),
        }),
      } satisfies TabView,
    ]),
  );
}

interface WorkspaceTabs {
  types: TabRegistry;
  views: TabViews;
}

export function workspaceTabView(views: TabViews, tab: OpenFile): TabView | undefined {
  if (!tab.virtual) return;
  const view = views[tab.virtual];
  if (view) return view;
  const backend = tab.params?.backend;
  if (tab.virtual !== "agent" && typeof backend === "string") return agentChat(backend);
  return undefined;
}
const workspaceTabsKey: InjectionKey<WorkspaceTabs> = Symbol.for("projector.workspace-tabs");
/**
 * Composes the tab kinds of a workspace: base kinds, kinds of the profile, views of the
 * embedding page and host behavior. Descendants read them through `useWorkspaceTabs`.
 */
export function useWorkspaceTabTypes(
  profile: WorkspaceProfile,
  views: TabViews = {},
  behaviors: Record<string, TabBehavior> = {},
) {
  const types = createTabRegistry(baseTabTypes, profile.tabs);
  const knownAgentViews: TabViews = {};
  const tabs = shallowReactive<WorkspaceTabs>({ types, views: {} });
  // A plugin can add an agent, a chat tab or a browser contribution after the workspace is mounted.
  watchEffect(
    () => {
      for (const agent of clientAgents())
        if (!agent.builtin) knownAgentViews[agent.program] = agentChat(agent.backend);
      tabs.views = { ...knownAgentViews, ...baseTabViews(), ...views, ...pluginTabViews() };
    },
    { flush: "sync" },
  );
  provide(workspaceTabsKey, tabs);
  const detach = Object.entries(behaviors).map(([id, behavior]) => types.behave(id, behavior));
  onBeforeUnmount(() => detach.forEach((fn) => fn()));
  return types;
}
export function useWorkspaceTabs() {
  const tabs = inject(workspaceTabsKey);
  if (!tabs) throw new Error("Workspace tabs are not provided");
  return tabs;
}

const tabHostKey: InjectionKey<TabHost> = Symbol.for("projector.tab-host");
export const provideTabHost = (host: TabHost) => provide(tabHostKey, host);
export function useTabHost() {
  const host = inject(tabHostKey);
  if (!host) throw new Error("Tab host is not provided");
  return host;
}
