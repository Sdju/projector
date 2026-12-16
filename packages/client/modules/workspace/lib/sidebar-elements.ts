import type { IconName } from "../../../common/icons/registry.ts";

export interface SidebarElementItem {
  id: string;
  title: string;
  icon: IconName;
  command?: string;
}
