<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { computed, nextTick, ref, useId, watch } from "vue";
import { useCommandScope } from "../../../common/utilities/commands.ts";
import { tabDrag } from "../../../common/utilities/tab-drag.ts";
import ContextMenu from "../../../common/ui/ContextMenu.vue";
import UiIsland from "../../../common/ui/UiIsland.vue";
import { useIslandMenu } from "../../../common/utilities/island-menu.ts";
import DockTabItem from "./DockTabItem.vue";
import type { ContextMenuItem } from "../../../common/ui/context-menu.ts";
import {
  registerTabCommands,
  tabCommandId,
  type DockCommandHandlers,
  type DockTab,
} from "../lib/tab-commands.ts";

type Tab = DockTab;
const props = defineProps<{
  tabs: Tab[];
  activeId: string;
  label: string;
  disabled?: boolean;
  /** Идентификатор полосы: по нему вкладки отличают перестановку от переноса из другой полосы. */
  group?: string;
  /** Полоса не в фокусе: выбранная вкладка подсвечивается слабее. */
  dim?: boolean;
  /** Тесная полоса: видна только выбранная вкладка, остальные — в списке с выбором. */
  compact?: boolean;
  actions?: (id: string) => ContextMenuItem[];
  closeSaved?: boolean;
  commandNamespace: string;
  projectId: string;
  commandHandlers: DockCommandHandlers;
}>();
const menu = ref<InstanceType<typeof ContextMenu>>();
const contextId = ref("");
function showContext(event: MouseEvent | KeyboardEvent, tab: Tab) {
  contextId.value = tab.id;
  commands.scope.activate();
  void menu.value?.open(event);
}
const commands = useCommandScope(`tabs:${useId()}`, () => ({
  surface: "tabs",
  namespace: props.commandNamespace,
  activeTab: props.activeId,
  tabs: JSON.stringify(props.tabs.map(({ id, label }) => ({ id, label }))),
  projectId: props.projectId,
  busy: !!props.disabled,
}));
const commandId = (action: string) => tabCommandId(props.commandNamespace, action);
const strip = ref<HTMLElement>();
const shown = computed(() =>
  props.compact ? props.tabs.filter((tab) => tab.id === props.activeId) : props.tabs,
);
const picker = useIslandMenu({
  anchor: "right",
  initialFocus: [".pick-item.current", ".pick-item"],
  items: ".pick-item",
});
function choose(id: string) {
  picker.close();
  commands.run(commandId("select"), { id });
}
function selectTab(id: string) {
  commands.run(commandId("select"), { id });
}
function closeTab(id: string) {
  commands.run(commandId("close"), { id });
}
const { findTab } = registerTabCommands({
  props,
  commands,
  contextId,
  strip,
  menu,
  startRename,
});
commands.scope.registerCommand({
  id: commandId("picker"),
  title: "Показать список вкладок блока",
  description:
    "Открывает список всех вкладок блока с выбором. Доступен, когда блок узкий и полоса показывает только выбранную вкладку.",
  enabled: () => !props.disabled && !!props.compact && props.tabs.length > 1,
  run: () => void picker.toggle(),
});
watch(
  () => props.compact,
  (compact) => !compact && picker.close(false),
);
const menuItems = computed<ContextMenuItem[]>(() => {
  const tab = findTab();
  if (!tab) return [];
  const item = (action: string, options: { separator?: boolean } = {}) =>
    commands.item(commandId(action), { id: tab.id }, options);
  const items: ContextMenuItem[] = [
    "close",
    "closeOthers",
    "closeLeft",
    "closeRight",
    "closeAll",
  ].map((action) => item(action));
  if (props.closeSaved) items.push(item("closeSaved"));
  if (tab.renameable) items.push(item("rename", { separator: true }));
  items.push(...(props.actions?.(tab.id) ?? []));
  return items.map((item) => ({ ...item, disabled: props.disabled || item.disabled }));
});
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) menu.value?.close(false);
  },
);
const editing = ref("");
const draft = ref("");
const dragging = ref("");
const groupId = computed(() => props.group ?? "");
const target = ref("");
const after = ref(false);

async function startRename(tab: Tab) {
  if (!tab.renameable || props.disabled) return;
  editing.value = tab.id;
  draft.value = tab.label;
  await nextTick();
  const input = strip.value?.querySelector<HTMLInputElement>("input");
  input?.focus();
  input?.select();
}
function finishRename(save: boolean) {
  const id = editing.value;
  editing.value = "";
  const label = draft.value.trim();
  if (id && save && label && label !== props.tabs.find((tab) => tab.id === id)?.label)
    commands.run(commandId("rename"), { id, label });
}
function middleClick(event: MouseEvent, id: string) {
  if (event.button !== 1) return;
  event.preventDefault();
  if (!props.disabled) commands.run(commandId("close"), { id });
}
function dragStart(event: DragEvent, id: string) {
  if (editing.value || props.disabled || !event.dataTransfer) {
    event.preventDefault();
    return;
  }
  dragging.value = id;
  tabDrag.value = { id, group: groupId.value };
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("application/x-projector-tab", id);
  event.dataTransfer.setData("text/plain", props.tabs.find((tab) => tab.id === id)?.label ?? id);
}
function accepts() {
  const drag = tabDrag.value;
  if (!drag || props.disabled) return false;
  return drag.group === groupId.value || !!props.commandHandlers.move;
}
function dragOver(event: DragEvent, id?: string) {
  if (!accepts()) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  const element = event.currentTarget as HTMLElement;
  const bounds = element.getBoundingClientRect();
  target.value = id ?? props.tabs.at(-1)?.id ?? "";
  after.value = id === undefined || event.clientX > bounds.left + bounds.width / 2;
  const container = strip.value!;
  const viewport = container.getBoundingClientRect();
  if (event.clientX < viewport.left + 32) container.scrollLeft -= 24;
  else if (event.clientX > viewport.right - 32) container.scrollLeft += 24;
}
function endDrag() {
  if (dragging.value && tabDrag.value?.id === dragging.value) tabDrag.value = undefined;
  dragging.value = "";
  target.value = "";
}
function drop(event: DragEvent, id?: string) {
  const drag = tabDrag.value;
  if (!drag || !accepts()) return;
  event.preventDefault();
  const destination = id ?? props.tabs.at(-1)?.id;
  const place = id === undefined || after.value ? 1 : 0;
  if (drag.group === groupId.value) {
    if (destination && destination !== drag.id) {
      const ids = props.tabs.map((tab) => tab.id).filter((key) => key !== drag.id);
      ids.splice(ids.indexOf(destination) + place, 0, drag.id);
      commands.run(commandId("reorder"), { ids });
    }
  } else {
    const index = destination ? props.tabs.findIndex((tab) => tab.id === destination) + place : 0;
    void props.commandHandlers.move!(drag.id, index);
  }
  target.value = "";
  dragging.value = "";
  // The source element may be gone after a move, so its dragend never arrives.
  tabDrag.value = undefined;
}
function navigate(event: KeyboardEvent, id: string) {
  contextId.value = id;
  commands.keydown(event);
}
function activateTab(id: string) {
  contextId.value = id;
  commands.scope.activate();
}
function dblclickTab(tab: Tab) {
  if (tab.preview) commands.run(commandId("pin"), { id: tab.id });
  else if (tab.renameable) commands.run(commandId("rename"), { id: tab.id });
}
watch(
  () => props.activeId,
  async () => {
    await nextTick();
    strip.value
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  },
);
watch(
  () => props.tabs,
  () => {
    if (!props.tabs.some((tab) => tab.id === contextId.value)) menu.value?.close(false);
    if (!props.tabs.some((tab) => tab.id === editing.value)) editing.value = "";
    if (dragging.value && !props.tabs.some((tab) => tab.id === dragging.value)) endDrag();
  },
);
</script>

<template>
  <div
    ref="strip"
    class="workspace-tabs"
    :class="{ dim, compact }"
    role="tablist"
    :aria-label="label"
    @dragover.self.stop="dragOver($event)"
    @drop.self.stop="drop($event)"
    @dragleave="!strip?.contains($event.relatedTarget as Node) && (target = '')"
  >
    <DockTabItem
      v-for="tab in shown"
      :key="tab.id"
      v-model:draft="draft"
      :tab="tab"
      :active="tab.id === activeId"
      :disabled="disabled"
      :editing="editing === tab.id"
      :dragging="tab.id === dragging"
      :drop-before="tab.id === target && !after && tab.id !== dragging"
      :drop-after="tab.id === target && after && tab.id !== dragging"
      @context-menu="showContext"
      @drag-start="dragStart"
      @drag-over="dragOver"
      @drop="drop"
      @drag-end="endDrag"
      @middle-click="middleClick"
      @select="selectTab"
      @dblclick="dblclickTab"
      @focus-tab="activateTab"
      @navigate="navigate"
      @close="closeTab"
      @finish-rename="finishRename"
    >
      <template #icon="slotProps"><slot name="icon" :tab="slotProps.tab" /></template>
    </DockTabItem>
  </div>
  <span v-if="compact && tabs.length > 1" :ref="picker.trigger" class="tab-picker">
    <button
      type="button"
      class="picker-button"
      :class="{ open: picker.open.value }"
      :disabled="disabled"
      :title="`Все вкладки блока: ${tabs.length}`"
      :aria-label="`Все вкладки блока: ${tabs.length}`"
      aria-haspopup="dialog"
      :aria-expanded="picker.open.value"
      :aria-controls="picker.open.value ? picker.id : undefined"
      :data-command="commandId('picker')"
      @click="commands.run(commandId('picker'))"
    >
      <span class="picker-count">{{ tabs.length }}</span>
      <ProjectorIcon name="chevron-down" aria-hidden="true" />
    </button>
  </span>
  <UiIsland v-if="compact" :menu="picker" :label="`Вкладки: ${label}`" :width="280">
    <button
      v-for="tab in tabs"
      :key="tab.id"
      type="button"
      class="pick-item"
      :class="{ current: tab.id === activeId }"
      :aria-current="tab.id === activeId ? 'true' : undefined"
      :title="tab.title ?? tab.label"
      @click="choose(tab.id)"
    >
      <slot name="icon" :tab="tab" />
      <span class="pick-label u-truncate">{{ tab.label }}</span>
      <span
        v-if="tab.dirty || tab.saving"
        class="pick-state"
        :class="{ error: tab.error }"
        role="status"
        :aria-label="
          tab.saving ? 'Сохраняется' : tab.error ? 'Не удалось сохранить' : 'Не сохранено'
        "
      />
      <ProjectorIcon
        name="check"
        v-if="tab.id === activeId"
        class="pick-check"
        aria-hidden="true"
      />
    </button>
  </UiIsland>
  <ContextMenu ref="menu" :items="menuItems" :label="`Действия: ${label}`" />
</template>

<style scoped>
.workspace-tabs {
  display: flex;
  height: 36px;
  flex-shrink: 0;
  overflow-x: auto;
  background: var(--theme-panel-background, var(--bg-sunken));
  border-bottom: 1px solid var(--line);
  scrollbar-width: thin;
}
/* Тесная полоса: одна выбранная вкладка занимает всё место, остальные — в списке справа */
.workspace-tabs.compact {
  overflow: hidden;
}
.compact .workspace-tab {
  flex: 1;
  min-width: 0;
  max-width: none;
}
.dim .workspace-tab.selected {
  border-top-color: var(--line-strong);
}
.tab-picker {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  height: 36px;
  padding: 0 var(--sp-1);
  border-bottom: 1px solid var(--line);
  border-left: 1px solid var(--line);
  background: var(--theme-panel-background, var(--bg-sunken));
}
.picker-button {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 28px;
  padding: 0 var(--sp-1);
  border-radius: var(--r-sm);
  color: var(--muted);
  font: var(--fs-2xs) var(--mono);
}
.picker-button:hover:not(:disabled),
.picker-button.open {
  background: var(--active);
  color: var(--text);
}
.picker-button svg {
  width: 14px;
  height: 14px;
}
.pick-item {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  min-height: var(--control-h);
  padding: 0 var(--sp-3);
  border-radius: var(--r-md);
  color: var(--text);
  text-align: left;
}
.pick-item:hover,
.pick-item:focus-visible {
  background: var(--hover);
  outline: none;
}
.pick-item.current {
  background: var(--active);
}
.pick-label {
  flex: 1;
  min-width: 0;
}
.pick-state {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--text);
}
.pick-state.error {
  background: var(--err);
}
.pick-check {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--focus);
}
</style>
