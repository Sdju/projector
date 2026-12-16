import { groupSidebar } from "../../workspace-api/index.ts";
import type { SidebarAlign, SidebarLayout } from "./sidebar-layout.ts";
import type { SidebarItem } from "./sidebar-item.ts";

export interface SidebarTabGroup {
  id: string;
  utility: boolean;
  align: SidebarAlign;
  items: SidebarItem[];
}

export const PROJECT_SETTINGS_SIDEBAR_ITEM: SidebarItem = {
  id: "project-settings",
  title: "Настройки проекта",
  icon: "sliders-horizontal",
  badge: 0,
  command: "ide.workbench.project.settings.open",
};

export const sidebarVisibilityKey = (id: string) => `sidebar:${id}`;

/** Sidebar groups aligned from start to end, with hidden utility entries removed on the rail. */
export function buildSidebarTabGroups(
  items: readonly SidebarItem[],
  layout: SidebarLayout,
  vertical: boolean,
  hidden: readonly string[],
): SidebarTabGroup[] {
  const all = groupSidebar(items as SidebarItem[])
    .map(([root, ...children]): SidebarTabGroup => ({
      id: root!.id,
      utility: !!root!.utility,
      align: layout.alignOf(root!.id),
      items: [root!, ...children].filter(
        (item) => !vertical || !hidden.includes(sidebarVisibilityKey(item.id)),
      ),
    }))
    .filter((group) => group.items.length);
  return [
    ...layout.sort(all.filter((group) => group.align === "start")),
    ...layout.sort(all.filter((group) => group.align === "end")),
  ];
}
