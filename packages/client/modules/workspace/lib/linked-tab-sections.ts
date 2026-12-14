import { ref, watch, type Ref } from "vue";
import type { SidebarType } from "../../workspace-api/index.ts";
import {
  provideTabSidebarHost,
  type TabSidebarSpec,
} from "../../../common/utilities/tab-sidebar.ts";
import { createPanelHosts } from "../panel-hosts.ts";
import PanelHost from "../ui/PanelHost.vue";
import type { SidebarSide } from "./sidebar-layout.ts";
import type { SidebarView } from "./sidebar-views.ts";

/** Общий SidebarView для всех динамических секций, привязанных к вкладкам. */
export const tabSidebarView: SidebarView = {
  icon: "settings",
  component: PanelHost,
  props: (host, _selected, type) => ({ id: type?.id ?? "", registry: host.sidebarHosts }),
  refreshGutter: true,
};

export interface LinkedTabSectionsOptions {
  sections?: Ref<SidebarType[]>;
  activeKey: Ref<string>;
  section: Ref<string>;
  asideSection: Ref<string>;
  leftCollapsed: Ref<boolean>;
  rightCollapsed: Ref<boolean>;
  sideOf: (id: string) => SidebarSide;
  hasSection?: (id: string) => boolean;
  revealTab: (key: string) => void;
  closeTab: (key: string) => Promise<void>;
  provideHost?: boolean;
  onRemoved?: (id: string, removed: SidebarType) => void;
}

/**
 * Динамические секции боковой панели, жёстко связанные 1:1 с открытыми вкладками дока:
 * - закрытие вкладки удаляет секцию, закрытие секции закрывает вкладку (с учётом beforeClose);
 * - активация вкладки активирует секцию (если её боковая панель не свёрнута);
 * - выбор секции в боковой панели активирует связанную вкладку.
 */
export function useLinkedTabSections(options: LinkedTabSectionsOptions) {
  const linkedSections = options.sections ?? ref<SidebarType[]>([]);
  const sidebarHosts = createPanelHosts();
  let syncingFromTab = false;
  let syncingFromSection = false;

  function findByTab(tabKey: string) {
    return linkedSections.value.find((item) => item.tabKey === tabKey);
  }
  function findById(id: string) {
    return linkedSections.value.find((item) => item.id === id);
  }

  function syncSectionFromTab(tabKey: string) {
    const linked = findByTab(tabKey);
    if (!linked) return;
    const side = options.sideOf(linked.id);
    if (side === "right") {
      if (options.rightCollapsed.value || options.asideSection.value === linked.id) return;
      syncingFromTab = true;
      try {
        options.asideSection.value = linked.id;
      } finally {
        syncingFromTab = false;
      }
      return;
    }
    if (options.leftCollapsed.value || options.section.value === linked.id) return;
    syncingFromTab = true;
    try {
      options.section.value = linked.id;
    } finally {
      syncingFromTab = false;
    }
  }

  function syncTabFromSection(sectionId: string) {
    const linked = findById(sectionId);
    if (!linked?.tabKey || options.activeKey.value === linked.tabKey) return;
    syncingFromSection = true;
    try {
      options.revealTab(linked.tabKey);
    } finally {
      syncingFromSection = false;
    }
  }

  watch(
    options.activeKey,
    (key) => {
      if (!syncingFromSection && key) syncSectionFromTab(key);
    },
    { flush: "sync" },
  );
  watch(
    options.section,
    (id) => {
      if (!syncingFromTab && !options.leftCollapsed.value) syncTabFromSection(id);
    },
    { flush: "sync" },
  );
  watch(
    options.asideSection,
    (id) => {
      if (!syncingFromTab && !options.rightCollapsed.value) syncTabFromSection(id);
    },
    { flush: "sync" },
  );
  watch(
    options.leftCollapsed,
    (collapsed, prev) => {
      if (prev && !collapsed && !syncingFromTab) syncTabFromSection(options.section.value);
    },
    { flush: "sync" },
  );
  watch(
    options.rightCollapsed,
    (collapsed, prev) => {
      if (prev && !collapsed && !syncingFromTab) syncTabFromSection(options.asideSection.value);
    },
    { flush: "sync" },
  );

  function bind(tabKey: string, spec: TabSidebarSpec): () => void {
    const id = spec.id ?? `tab-sidebar:${tabKey}`;
    const entry: SidebarType = {
      id,
      title: spec.title,
      icon: spec.icon,
      group: spec.group,
      kind: "tab-sidebar",
      closable: true,
      utility: spec.utility,
      tabKey,
    };
    const index = linkedSections.value.findIndex((item) => item.id === id);
    if (index >= 0) linkedSections.value.splice(index, 1, entry);
    else linkedSections.value.push(entry);

    if (options.activeKey.value === tabKey) syncSectionFromTab(tabKey);

    return () => {
      const at = linkedSections.value.indexOf(entry);
      if (at < 0) return;
      linkedSections.value.splice(at, 1);
      if (options.onRemoved) {
        options.onRemoved(id, entry);
      } else if (entry.group && options.hasSection?.(entry.group)) {
        if (options.section.value === id) options.section.value = entry.group;
        if (options.asideSection.value === id) options.asideSection.value = entry.group;
      } else if (options.section.value === id && options.sideOf("files") === "left") {
        options.section.value = options.hasSection?.("files") ? "files" : "";
      }
    };
  }

  function closeLinkedSection(id: string): boolean {
    const entry = findById(id);
    if (!entry?.tabKey) return false;
    void options.closeTab(entry.tabKey);
    return true;
  }

  if (options.provideHost) {
    provideTabSidebarHost({
      bind,
      target: (id) => sidebarHosts.hosts[id],
      close: (id) => void closeLinkedSection(id),
    });
  }

  return {
    linkedSections,
    sidebarHosts,
    bind,
    closeLinkedSection,
  };
}
