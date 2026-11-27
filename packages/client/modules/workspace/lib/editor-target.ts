import { dockGroups, groupOfPanel, type DockLayout, type DockTarget } from "../../dock/index.ts";

export function editorTargetBeside(
  layout: DockLayout,
  id: string,
  lastEditor?: string,
): DockTarget {
  const editors = dockGroups(layout).filter(
    (group) => group.role === "editor" && !group.hidden && !group.panel,
  );
  const current =
    editors.find((group) => group.id === layout.focused) ??
    editors.find((group) => group.id === lastEditor) ??
    editors[0];
  const other = editors.find((group) => group.id !== current?.id);
  if (other) return { groupId: other.id, zone: "center" };
  const source = groupOfPanel(layout, id);
  // The dock skips splitting the sole tab of its own group. In that case split at the root.
  const groupId = current === source && source?.panels.length === 1 ? undefined : current?.id;
  return { groupId, zone: "right" };
}
