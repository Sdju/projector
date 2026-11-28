import { nextTick, onBeforeUnmount, watch, type Ref } from "vue";
import {
  parseDockLayout,
  serializeDockLayout,
  ensurePanelGroup,
  type DockLayout,
} from "../../dock/index.ts";
import type { SidebarRegistry, SidebarType, TabParams } from "../../workspace-api/index.ts";
import {
  fileScopeKey,
  isLiveScope,
  type FileScope,
} from "@ai-projector/core/modules/workspace/index.ts";
import { isCsv, isLiveFile, type OpenFile, type OpenFileOptions } from "../open-file.ts";
import { useSessionSnapshot } from "../../../common/utilities/session-snapshot.ts";
import { workspaceSessionSchema, type WorkspaceSession } from "../session.ts";
import type { MobileSurface } from "./mobile-surfaces.ts";

export interface WorkspaceSessionContext {
  projectId: () => string;
  /** Whether tabs and layout survive a reload (profile feature). */
  persist: boolean;
  initialLayout: () => DockLayout;
  tabs: Ref<OpenFile[]>;
  layout: Ref<DockLayout>;
  restoringSession: Ref<boolean>;
  activeKey: Ref<string>;
  section: Ref<string>;
  /** Sections of this workspace; a saved one it does not have falls back to files. */
  sections: SidebarRegistry;
  /** Checks the live registry, including sections restored from the session. */
  sectionExists?: (id: string) => boolean;
  /** Temporary sections (commit tree, comparison) that live outside the profile. */
  extraSections?: Ref<SidebarType[]>;
  /** Rebuilds temporary sections from a session before the saved section is selected. */
  restoreSections?: (sections: SidebarType[]) => void;
  treeWidth: Ref<number | undefined>;
  asideWidth?: Ref<number | undefined>;
  sidebarHidden: Ref<boolean>;
  /** Local override of the global right-panel preference (`undefined` — follow the setting). */
  rightPanel?: Ref<boolean | undefined>;
  /** Последняя запущенная сессия (программа или встроенный агент). */
  launcher?: Ref<string>;
  mobile: Ref<boolean>;
  mobileSurface: Ref<MobileSurface>;
  /** Whether the profile has terminals; a saved terminal surface falls back to the editor without them. */
  terminals: boolean;
  /** Добавляет вкладку зарегистрированного типа без выбора; `undefined` — тип неизвестен профилю. */
  ensureTab: (id: string, params?: TabParams) => string | undefined;
  openFile: (
    path: string,
    line?: number,
    column?: number,
    staged?: boolean,
    options?: OpenFileOptions,
  ) => Promise<number | undefined>;
  openCommitFile: (hash: string, path: string, preview?: boolean) => Promise<number | undefined>;
  openPullFile: (
    number: number,
    path: string,
    head?: string,
    preview?: boolean,
    base?: string,
  ) => Promise<number | undefined>;
  fileGeneration: () => number;
  resetFiles: () => void;
  resetGit: () => void;
  reloadGit: () => void;
}

/** Сохраняет и восстанавливает вкладки, раскладку и размеры панелей проекта; сбрасывает всё при смене проекта. */
export function useWorkspaceSession(ctx: WorkspaceSessionContext) {
  const sectionScopes = (sections: readonly SidebarType[]) =>
    new Set(
      sections.flatMap((type) => {
        const scope = type.params?.scope as FileScope | undefined;
        return scope ? [fileScopeKey(scope)] : [];
      }),
    );
  const session = useSessionSnapshot(
    () => `projector:workspace:v1:${ctx.projectId()}`,
    (): WorkspaceSession => {
      const sections = ctx.extraSections?.value ?? [];
      const scopes = sectionScopes(sections);
      return {
        sections,
        tabs: ctx.tabs.value
          // A snapshot tab travels with the temporary section that gives it a tree.
          .filter(
            (tab) =>
              !tab.localFile &&
              (isLiveFile(tab) ||
                (!!tab.scope && !isLiveScope(tab.scope) && scopes.has(fileScopeKey(tab.scope)))),
          )
          .map((tab) => ({
            key: tab.key,
            path: tab.path,
            virtual: tab.virtual,
            params: tab.params,
            commit: tab.commit,
            pull: tab.pull,
            pullBase: tab.pullBase,
            scope: tab.scope,
            originalPath: tab.originalPath,
            external: tab.external,
            staged: tab.staged,
            markdownMode: tab.markdownMode,
            csvMode: isCsv(tab) ? tab.csvMode : undefined,
          })),
        activeKey: ctx.activeKey.value,
        section: ctx.section.value,
        mobileSurface: ctx.mobileSurface.value,
        treeWidth: ctx.treeWidth.value,
        asideWidth: ctx.asideWidth?.value,
        sidebarHidden: ctx.sidebarHidden.value,
        rightPanel: ctx.rightPanel?.value,
        launcher: ctx.launcher?.value,
        layout: serializeDockLayout(ctx.layout.value),
      };
    },
    workspaceSessionSchema,
    () => ctx.persist && !ctx.restoringSession.value,
  );
  let sessionGeneration = 0;
  async function restoreSession(saved: WorkspaceSession | undefined, generation: number) {
    try {
      for (const tab of saved?.tabs ?? []) {
        if (generation !== sessionGeneration) return;
        if (tab.virtual) {
          // A kind the profile does not know (older session, other source) is dropped.
          // Sessions before params kept a commit overview as `commit`.
          ctx.ensureTab(tab.virtual, tab.params ?? (tab.commit ? { hash: tab.commit } : undefined));
          continue;
        }
        // Old sessions may have saved the returned SHA under a different requested tab key.
        const pullPrefix = `${tab.path}:pull:${tab.pull}:`;
        const savedHead = tab.key.startsWith(pullPrefix)
          ? tab.key.slice(pullPrefix.length).split(":", 1)[0]
          : tab.commit;
        const completed = tab.pull
          ? await ctx.openPullFile(tab.pull, tab.path, savedHead, false, tab.pullBase)
          : tab.commit
            ? await ctx.openCommitFile(tab.commit, tab.path, false)
            : await ctx.openFile(tab.path, undefined, undefined, tab.staged, {
                external: tab.external,
                scope: tab.scope ?? (tab.rev ? { kind: "commit", rev: tab.rev } : undefined),
                originalPath: tab.originalPath,
                preview: false,
                // Устаревшая вкладка (например, diff исчезнувшего изменения) просто не откроется.
                quiet: true,
              });
        // A project switch or a user opening another file takes precedence over restoration.
        if (
          generation !== sessionGeneration ||
          completed === undefined ||
          completed !== ctx.fileGeneration()
        )
          return;
        const file = ctx.tabs.value.find((file) => file.key === tab.key);
        if (file) {
          file.markdownMode = tab.markdownMode;
          file.csvMode = tab.csvMode;
        }
      }
      // Sessions saved before layouts existed only know the active tab.
      if (
        generation === sessionGeneration &&
        !parseDockLayout(saved?.layout) &&
        ctx.tabs.value.some((tab) => tab.key === saved?.activeKey)
      )
        ctx.activeKey.value = saved!.activeKey;
    } finally {
      if (generation === sessionGeneration) {
        ctx.restoringSession.value = false;
        // Opening tabs resets the surface to the editor; let those reactions settle before restoring it.
        await nextTick();
        if (generation === sessionGeneration && ctx.mobile.value && saved?.mobileSurface)
          ctx.mobileSurface.value =
            saved.mobileSurface === "terminal" && !ctx.terminals ? "editor" : saved.mobileSurface;
      }
    }
  }

  watch(
    () => ctx.projectId(),
    () => {
      const saved = ctx.persist ? session.read() : undefined;
      const generation = ++sessionGeneration;
      ctx.restoringSession.value = true;
      ctx.resetFiles();
      ctx.resetGit();
      ctx.layout.value = ensurePanelGroup(parseDockLayout(saved?.layout) ?? ctx.initialLayout());
      ctx.restoreSections?.(saved?.sections ?? []);
      const exists = (id: string) =>
        ctx.sectionExists ? ctx.sectionExists(id) : ctx.sections.has(id);
      ctx.section.value = exists(saved?.section ?? "") ? saved!.section : "files";
      ctx.treeWidth.value = saved?.treeWidth;
      if (ctx.asideWidth) ctx.asideWidth.value = saved?.asideWidth;
      ctx.sidebarHidden.value = !!saved?.sidebarHidden;
      if (ctx.rightPanel) ctx.rightPanel.value = saved?.rightPanel;
      if (ctx.launcher) ctx.launcher.value = saved?.launcher || "shell";
      ctx.reloadGit();
      void restoreSession(saved, generation);
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    ++sessionGeneration;
  });
}
