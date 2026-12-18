import type { IconName } from "../../ui/icons/index.ts";

export interface SidebarElementItem {
  id: string;
  title: string;
  icon: IconName;
  command?: string;
}
