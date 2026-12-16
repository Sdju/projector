import type { SettingsSection } from "../sections.ts";

export interface SettingsHeading {
  title: string;
  description?: string;
  trail: string[];
  icon?: string;
  badge?: { component: unknown; props?: Record<string, unknown> };
}

/** Заголовок текущей страницы настроек: вложенный item или сам раздел. */
export function buildSettingsHeading(
  section: SettingsSection | undefined,
  selected: string,
): SettingsHeading | undefined {
  const item = section?.items?.find((entry) => entry.id === selected);
  if (!section) return;
  return {
    title: item?.title ?? section.title,
    description: item ? item.description : section.description,
    trail: item ? [section.group, section.title] : [section.group],
    icon: item ? item.icon : section.icon,
    badge: item?.badgeComponent
      ? { component: item.badgeComponent, props: { ...item.badgeProps, size: 22 } }
      : undefined,
  };
}
