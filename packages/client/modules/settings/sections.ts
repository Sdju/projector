import type { Component } from "vue";

/** Sections belong to their owners; the workbench only renders this contract. */
export interface SettingsSection {
  id: string;
  title: string;
  group: string;
  description: string;
  keywords: string;
  /** Имя иконки из ProjectorIcon для навигации в боковой панели. */
  icon?: string;
  /** Own page of the section. Omit when the section is only a group of nested pages. */
  component?: Component;
  props?: Record<string, unknown>;
  /** Pages of the section listed under it in the navigation, e.g. one per run scenario. */
  items?: SettingsItem[];
  /** Makes the items draggable (and Alt+arrows movable); receives the new order of item IDs. */
  reorder?: (ids: string[]) => void;
}

/** A page nested under a section; selecting it opens the section with that page. */
export interface SettingsItem {
  id: string;
  title: string;
  description?: string;
  keywords?: string;
  /** Имя иконки из ProjectorIcon для строки навигации. */
  icon?: string;
  /** Кастомный компонент-индикатор слева (например, RoleAvatar). */
  badgeComponent?: Component;
  badgeProps?: Record<string, unknown>;
  /** A short note next to the title, e.g. "основной". */
  hint?: string;
  /** Marks the page as needing attention. */
  problem?: boolean;
  /** Stays put when the section has `reorder` (built-ins mixed with user items). */
  locked?: boolean;
  /** Own form; without it the parent component reads the selected item id. */
  component?: Component;
  props?: Record<string, unknown>;
}

/** Что общая рабочая область настроек отдаёт владельцу вкладки для снапшота агента. */
export interface SettingsReadoutState {
  section: string;
  sectionTitle: string;
  query: string;
  visible: number;
}
