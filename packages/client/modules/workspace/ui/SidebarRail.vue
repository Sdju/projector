<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import type { SidebarAlign, SidebarLayout, SidebarSide } from "../lib/sidebar-layout.ts";
import type { SidebarItem } from "../lib/sidebar-item.ts";
import type { SidebarTabGroup } from "../lib/sidebar-tabs.ts";

const props = defineProps<{
  section: string;
  side: SidebarSide;
  layout: SidebarLayout;
  groups: SidebarTabGroup[];
  collapsed?: boolean;
  label?: string;
  showProjectSettings: boolean;
  settingsItem: SidebarItem;
}>();
const emit = defineEmits<{
  command: [id: string, args?: unknown];
  select: [id: string];
  sectionMenu: [event: MouseEvent, item: SidebarItem];
}>();

type RailDrop =
  | { kind: "group"; id: string; align: SidebarAlign; after: boolean }
  | { kind: "edge"; align: SidebarAlign };

const SIDEBAR_MIME = "application/x-projector-sidebar-section";
const rail = ref<HTMLElement>();
const dropState = ref<RailDrop>();
const dragging = computed({
  get: () => props.layout.drag.value,
  set: (value) => {
    props.layout.drag.value = value;
  },
});
watch(dragging, () => (dropState.value = undefined), { flush: "sync" });
const firstEnd = computed(() => props.groups.find((group) => group.align === "end"));

function endDrag() {
  dragging.value = undefined;
  dropState.value = undefined;
}
function dragStart(event: DragEvent, id: string) {
  dragging.value = { id, side: props.side };
  if (event.dataTransfer) {
    event.dataTransfer.setData(SIDEBAR_MIME, id);
    event.dataTransfer.effectAllowed = "move";
  }
}
function resolveDrop(clientY: number): RailDrop | undefined {
  const item = dragging.value;
  const container = rail.value;
  if (!item || !container) return;
  const nodes = [...container.querySelectorAll<HTMLElement>("[data-group-id]")];
  const startNodes = nodes.filter((node) => node.dataset.align === "start");
  const endNodes = nodes.filter((node) => node.dataset.align === "end");
  const railRect = container.getBoundingClientRect();
  const startBottom = startNodes.at(-1)?.getBoundingClientRect().bottom ?? railRect.top;
  const endTop = endNodes[0]?.getBoundingClientRect().top ?? railRect.bottom;
  const splitY =
    endNodes.length === 0
      ? Math.min((startBottom + endTop) / 2, railRect.bottom - 8)
      : (startBottom + endTop) / 2;
  const targetAlign: SidebarAlign = clientY < splitY ? "start" : "end";
  const zoneNodes = targetAlign === "start" ? startNodes : endNodes;
  if (zoneNodes.length) {
    for (const node of zoneNodes) {
      const rect = node.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) {
        const id = node.dataset.groupId!;
        return id !== item.id && props.layout.canMove(item.id, props.side, id, targetAlign)
          ? { kind: "group", id, align: targetAlign, after: false }
          : undefined;
      }
    }
    const id = zoneNodes.at(-1)!.dataset.groupId!;
    return id !== item.id && props.layout.canMove(item.id, props.side, id, targetAlign)
      ? { kind: "group", id, align: targetAlign, after: true }
      : undefined;
  }
  return props.layout.canMove(item.id, props.side, undefined, targetAlign)
    ? { kind: "edge", align: targetAlign }
    : undefined;
}
function railDragOver(event: DragEvent) {
  if (!dragging.value || !event.dataTransfer?.types.includes(SIDEBAR_MIME)) {
    dropState.value = undefined;
    return;
  }
  const target = resolveDrop(event.clientY);
  dropState.value = target;
  if (!target) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
}
function railDragLeave(event: DragEvent) {
  if (!(event.relatedTarget instanceof Node) || !rail.value?.contains(event.relatedTarget))
    dropState.value = undefined;
}
function railDrop(event: DragEvent) {
  const item = dragging.value;
  if (!item || !event.dataTransfer?.types.includes(SIDEBAR_MIME)) return;
  const target = resolveDrop(event.clientY);
  if (!target) return;
  event.preventDefault();
  emit(
    "command",
    "ide.workbench.section.move",
    target.kind === "group"
      ? {
          from: item.id,
          side: props.side,
          align: target.align,
          to: target.id,
          after: target.after,
        }
      : { from: item.id, side: props.side, align: target.align },
  );
  endDrag();
}
function selectItem(item: SidebarItem) {
  if (item.command) emit("command", item.command);
  else emit("select", item.id);
}
</script>

<template>
  <nav
    ref="rail"
    class="side-tabs vertical"
    :aria-label="label ?? 'Разделы проекта'"
    @dragover="railDragOver"
    @dragleave="railDragLeave"
    @drop.stop="railDrop"
  >
    <i
      v-if="dropState?.kind === 'edge' && dropState.align === 'start'"
      class="rail-drop-line"
      data-align="start"
      aria-hidden="true"
    />
    <template v-for="group in groups" :key="group.id">
      <i v-if="group === firstEnd" class="rail-divider" aria-hidden="true" />
      <div
        class="side-group"
        :data-group-id="group.id"
        :data-align="group.align"
        :class="{
          grouped: group.items.length > 1,
          dragging: dragging?.id === group.id && dragging.side === side,
          'drop-before':
            dropState?.kind === 'group' && dropState.id === group.id && !dropState.after,
          'drop-after': dropState?.kind === 'group' && dropState.id === group.id && dropState.after,
        }"
        draggable="true"
        @dragstart="dragStart($event, group.id)"
        @dragend="endDrag"
      >
        <template v-for="(item, index) in group.items" :key="item.id">
          <i v-if="index" class="side-separator" aria-hidden="true" />
          <button
            :class="{ selected: section === item.id && !collapsed }"
            :aria-pressed="section === item.id && !collapsed"
            :title="item.closable ? `${item.title} · ПКМ: закрыть` : item.title"
            :aria-label="item.badge ? `${item.title}: ${item.badge}` : item.title"
            aria-haspopup="menu"
            @click="selectItem(item)"
            @contextmenu="emit('sectionMenu', $event, item)"
          >
            <ProjectorIcon
              :name="item.icon"
              :class="{ 'git-logo': item.id === 'git' }"
              aria-hidden="true"
            />
            <span v-if="item.badge" aria-hidden="true">{{ item.badge }}</span>
          </button>
        </template>
      </div>
    </template>
    <i v-if="!firstEnd" class="rail-divider" aria-hidden="true" />
    <i
      v-if="dropState?.kind === 'edge' && dropState.align === 'end'"
      class="rail-drop-line"
      data-align="end"
      aria-hidden="true"
    />
    <div v-if="showProjectSettings" class="side-actions">
      <UiButton
        shape="icon"
        size="sm"
        title="Настройки проекта"
        aria-label="Настройки проекта"
        data-command="ide.workbench.project.settings.open"
        @click="emit('command', 'ide.workbench.project.settings.open')"
        @contextmenu="emit('sectionMenu', $event, settingsItem)"
      >
        <ProjectorIcon name="sliders-horizontal" aria-hidden="true" />
      </UiButton>
    </div>
  </nav>
</template>

<style scoped>
.side-tabs.vertical .side-group {
  position: relative;
}
.side-group.drop-before::before,
.side-group.drop-after::after {
  content: "";
  position: absolute;
  left: 2px;
  right: 2px;
  height: 2px;
  background: var(--focus);
  border-radius: 2px;
  pointer-events: none;
  z-index: 1;
}
.side-group.drop-before::before {
  top: -3px;
}
.side-group.drop-after::after {
  bottom: -3px;
}

.rail-drop-line {
  width: 28px;
  height: 2px;
  flex-shrink: 0;
  border-radius: 2px;
  background: var(--focus);
  pointer-events: none;
}
.side-group.dragging {
  opacity: 0.4;
}
.side-tabs {
  display: flex;
  flex-shrink: 0;
}
.side-actions {
  display: flex;
  align-items: center;
  flex-shrink: 0;
}
.git-logo :deep(path) {
  fill: currentColor;
}
.side-tabs span {
  color: var(--run);
  font: var(--fs-2xs) var(--mono);
}
/* Вертикальная полоса лежит прямо на фоне рабочей области, без рамки: островом остаётся только панель */
.side-tabs.vertical {
  flex-direction: column;
  align-items: center;
  width: calc(var(--rail-w, 40px) - var(--island-gap));
  min-width: calc(var(--rail-w, 40px) - var(--island-gap));
  max-width: calc(var(--rail-w, 40px) - var(--island-gap));
  height: auto;
  gap: var(--sp-1);
  padding: 0;
  border: 0;
  overflow-x: hidden;
  overflow-y: auto;
}
.side-tabs.vertical .side-group {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex-shrink: 0;
  width: 32px;
  border-radius: var(--r-md);
}
/* Дочерние разделы делят подложку с родителем: это одна «стопка», а не отдельные кнопки */
.side-tabs.vertical .side-group.grouped {
  background: var(--bg-2);
}
/* Нижняя группа служебных разделов: тонкая черта прижата к низу, настройки проекта идут следом */
.side-tabs.vertical .rail-divider {
  width: 16px;
  height: 1px;
  flex-shrink: 0;
  margin-top: auto;
  background: var(--line-strong);
}
.side-tabs.vertical .rail-divider ~ .side-actions {
  margin-top: 0;
}
.side-tabs.vertical .side-separator {
  width: 16px;
  height: 1px;
  flex-shrink: 0;
  background: var(--line-strong);
}
.side-tabs.vertical .side-group > button {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 32px;
  min-width: 32px;
  height: 32px;
  min-height: 32px;
  border: 0;
  border-radius: var(--r-md);
}
.side-tabs.vertical .side-group > button:hover {
  background: var(--hover);
}
.side-tabs.vertical .side-group > button.selected {
  background: var(--active);
}
.side-tabs.vertical .side-group > button svg,
.side-tabs.vertical .side-group > button :deep(svg) {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}
.side-tabs.vertical .side-group > button span {
  position: absolute;
  top: 0;
  right: 0;
  min-width: 14px;
  padding: 0 3px;
  border-radius: var(--r-full);
  background: var(--bg-3);
  line-height: 14px;
  text-align: center;
}
.side-tabs.vertical .side-actions {
  flex-direction: column;
  flex-shrink: 0;
  margin: auto 0 0;
  padding: 0;
  border-left: 0;
  gap: var(--sp-1);
}
.side-tabs.vertical .side-actions :deep(.btn.icon) {
  width: 32px;
  min-width: 32px;
  height: 32px;
  min-height: 32px;
}
.side-tabs.vertical .side-actions :deep(svg) {
  width: 16px;
  height: 16px;
}
</style>
