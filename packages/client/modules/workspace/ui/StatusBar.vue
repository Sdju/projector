<script setup lang="ts">
import { dockDragging, endDockDrag } from "../lib/dock-layout.ts";
import DockItems from "./DockItems.vue";

/**
 * Нижняя панель рабочей области. Сами элементы рисует общая лента `DockItems`,
 * а этот компонент добавляет приём сбросов на фон панели.
 */
defineProps<{ inbox?: boolean }>();
const emit = defineEmits<{ command: [id: string, args?: unknown] }>();

const dragging = dockDragging;
function dragOver(event: DragEvent) {
  if (!dragging.value) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
}
function dropOnBar(event: DragEvent) {
  const item = dragging.value;
  if (!item) return;
  event.preventDefault();
  emit("command", "ide.workbench.dock.item.place", { item, edge: "bottom" });
  endDockDrag();
}
</script>

<template>
  <footer class="status-bar" @dragenter="dragOver" @dragover="dragOver" @drop.stop="dropOnBar">
    <DockItems
      edge="bottom"
      align="start"
      :inbox="inbox"
      @command="(id, args) => emit('command', id, args)"
    />
    <span class="status-spacer" />
    <DockItems
      edge="bottom"
      align="end"
      :inbox="inbox"
      @command="(id, args) => emit('command', id, args)"
    />
  </footer>
</template>

<style scoped>
.status-bar {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  min-height: 24px;
  padding-inline: var(--sp-2);
  color: var(--muted);
  font-size: var(--fs-2xs);
  user-select: none;
}
.status-spacer {
  flex: 1;
  min-width: var(--sp-2);
}
@media (max-width: 600px) {
  .status-bar {
    flex-wrap: wrap;
    gap: 6px;
    padding-inline: 6px;
  }
  .status-spacer {
    display: none;
  }
  .status-bar :deep(.quota-bar:not(.tooltip-bar)) {
    min-width: 64px;
  }
}
</style>
