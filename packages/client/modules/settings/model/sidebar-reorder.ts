import { ref } from "vue";
import { placeId } from "../../../common/utilities/item-order.ts";
import type { SettingsItem, SettingsSection } from "../sections.ts";

/** Перестановка вложенных пунктов настроек перетаскиванием и Alt + стрелками. */
export function useSettingsSidebarReorder() {
  const itemDrag = ref("");
  const itemTarget = ref("");
  const itemAfter = ref(false);

  function itemDragStart(event: DragEvent, id: string) {
    itemDrag.value = id;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", id);
    }
  }
  function itemDragEnd() {
    itemDrag.value = "";
    itemTarget.value = "";
  }
  function rowAt(list: HTMLElement, clientY: number): { id: string; after: boolean } | undefined {
    let hit: { id: string; after: boolean } | undefined;
    for (const row of list.querySelectorAll<HTMLElement>(":scope > li")) {
      const bounds = row.getBoundingClientRect();
      const id = row.dataset.id ?? "";
      if (clientY < bounds.top) return hit ?? { id, after: false };
      hit = { id, after: clientY > bounds.top + bounds.height / 2 };
    }
    return hit;
  }
  function listDragOver(event: DragEvent, section: SettingsSection) {
    if (!itemDrag.value || !section.reorder) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const hit = rowAt(event.currentTarget as HTMLElement, event.clientY);
    itemTarget.value = hit && hit.id !== itemDrag.value ? hit.id : "";
    itemAfter.value = hit?.after ?? false;
  }
  function canReorder(section: SettingsSection, item?: SettingsItem): item is SettingsItem {
    return !!section.reorder && !!item && !item.locked;
  }
  function listDrop(event: DragEvent, section: SettingsSection) {
    if (!itemDrag.value || !section.reorder || !section.items) return;
    event.preventDefault();
    const hit = rowAt(event.currentTarget as HTMLElement, event.clientY);
    const dragged = itemDrag.value;
    const source = section.items.find((item) => item.id === dragged);
    itemDragEnd();
    if (!hit || !canReorder(section, source)) return;
    const ids = placeId(
      section.items.map((item) => item.id),
      dragged,
      hit.id,
      hit.after,
    );
    if (ids) section.reorder(ids);
  }
  function itemKey(event: KeyboardEvent, section: SettingsSection, index: number) {
    if (!event.altKey || !section.reorder || !section.items) return;
    const item = section.items[index];
    const to = event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1 : -1;
    const neighbor = section.items[to];
    if (!canReorder(section, item) || !canReorder(section, neighbor)) return;
    event.preventDefault();
    const ids = placeId(
      section.items.map((entry) => entry.id),
      item.id,
      neighbor.id,
      event.key === "ArrowDown",
    );
    if (ids) section.reorder(ids);
  }

  return {
    itemDrag,
    itemTarget,
    itemAfter,
    itemDragStart,
    itemDragEnd,
    listDragOver,
    canReorder,
    listDrop,
    itemKey,
  };
}
