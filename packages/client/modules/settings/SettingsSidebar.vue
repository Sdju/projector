<script setup lang="ts">
import type { SettingsItem, SettingsSection } from "./sections.ts";
import { placeId } from "../../common/utilities/item-order.ts";
import { ref, reactive } from "vue";
import ProjectorIcon from "../../common/icons/ProjectorIcon.vue";
import UiSidebarSection from "../../common/ui/UiSidebarSection.vue";

const props = defineProps<{
  groups: { group: string; sections: SettingsSection[] }[];
  selected: string;
  /** Внутри нативной боковой панели IDE: нативные секции, full-bleed строки и сворачивание. */
  plain?: boolean;
  /** Активен текстовый поиск: свёрнутые группы и подсписки временно раскрываются. */
  filtering?: boolean;
}>();
const emit = defineEmits<{ select: [id: string] }>();
const sidebar = ref<HTMLElement>();
const collapsedGroups = reactive(new Set<string>());
const collapsedSections = reactive(new Set<string>());
function toggleGroup(group: string) {
  if (collapsedGroups.has(group)) collapsedGroups.delete(group);
  else collapsedGroups.add(group);
}
function isGroupOpen(group: string, sections: SettingsSection[]) {
  if (props.filtering) return true;
  if (
    sections.some(
      (section) =>
        section.id === props.selected || section.items?.some((item) => item.id === props.selected),
    )
  )
    return true;
  return !collapsedGroups.has(group);
}
function toggleItems(id: string) {
  if (collapsedSections.has(id)) collapsedSections.delete(id);
  else collapsedSections.add(id);
}
function isItemsOpen(section: SettingsSection) {
  if (props.filtering) return true;
  if (section.items?.some((item) => item.id === props.selected)) return true;
  return !collapsedSections.has(section.id);
}
function revealSelection() {
  const button = sidebar.value?.querySelector<HTMLElement>('[aria-current="page"]');
  if (!button || !sidebar.value) return;
  const bounds = button.getBoundingClientRect();
  const container = sidebar.value.getBoundingClientRect();
  if (bounds.right > container.right) sidebar.value.scrollLeft += bounds.right - container.right;
  else if (bounds.left < container.left) sidebar.value.scrollLeft += bounds.left - container.left;
}
defineExpose({ revealSelection });
/* Reordering nested items by dragging them, or with Alt + arrows from the keyboard. */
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
/** The row under the pointer, or the nearest one above it; gaps between rows take drops too. */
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
</script>

<template>
  <nav ref="sidebar" class="sidebar" :class="{ plain }" aria-label="Разделы настроек">
    <template v-if="plain">
      <UiSidebarSection
        v-for="({ group, sections }, groupIndex) in groups"
        :key="group"
        :title="group"
        :count="sections.length"
        :bordered="groupIndex > 0"
        :open="isGroupOpen(group, sections)"
        @toggle="toggleGroup(group)"
      >
        <div class="plain-list">
          <template v-for="section in sections" :key="section.id">
            <div class="plain-row-wrap" :class="{ selected: section.id === selected }">
              <button
                type="button"
                class="plain-row"
                :aria-current="section.id === selected ? 'page' : undefined"
                :class="{ selected: section.id === selected }"
                @click="emit('select', section.id)"
              >
                <ProjectorIcon
                  v-if="section.icon"
                  :name="section.icon"
                  class="row-icon"
                  aria-hidden="true"
                />
                <span class="row-title">{{ section.title }}</span>
                <span v-if="section.items?.length" class="row-count">{{
                  section.items.length
                }}</span>
              </button>
              <button
                v-if="section.items?.length"
                type="button"
                class="plain-chevron"
                :aria-expanded="isItemsOpen(section)"
                :aria-label="
                  isItemsOpen(section)
                    ? `Свернуть «${section.title}»`
                    : `Развернуть «${section.title}»`
                "
                @click.stop="toggleItems(section.id)"
              >
                <ProjectorIcon
                  name="chevron-right"
                  class="chevron"
                  :class="{ open: isItemsOpen(section) }"
                  aria-hidden="true"
                />
              </button>
            </div>
            <ul
              v-if="section.items?.length && isItemsOpen(section)"
              class="plain-items"
              @dragover="listDragOver($event, section)"
              @drop="listDrop($event, section)"
            >
              <li
                v-for="(item, at) in section.items"
                :key="item.id"
                :data-id="item.id"
                :draggable="canReorder(section, item)"
                :class="{
                  dragging: itemDrag === item.id,
                  'drop-before': itemTarget === item.id && !itemAfter,
                  'drop-after': itemTarget === item.id && itemAfter,
                }"
                @dragstart="itemDragStart($event, item.id)"
                @dragend="itemDragEnd"
              >
                <button
                  type="button"
                  class="plain-subrow"
                  :aria-current="item.id === selected ? 'page' : undefined"
                  :class="{ selected: item.id === selected, problem: item.problem }"
                  @click="emit('select', item.id)"
                  @keydown="itemKey($event, section, at)"
                >
                  <component
                    :is="item.badgeComponent"
                    v-if="item.badgeComponent"
                    v-bind="item.badgeProps"
                  />
                  <ProjectorIcon
                    v-else-if="item.icon"
                    :name="item.icon"
                    class="row-icon sub"
                    aria-hidden="true"
                  />
                  <span class="item-title">{{ item.title }}</span>
                  <span v-if="item.hint" class="item-hint">{{ item.hint }}</span>
                </button>
              </li>
            </ul>
          </template>
        </div>
      </UiSidebarSection>
    </template>
    <template v-else>
      <div v-for="{ group, sections } in groups" :key="group" class="group">
        <h2>{{ group }}</h2>
        <template v-for="section in sections" :key="section.id">
          <button
            type="button"
            :aria-current="section.id === selected ? 'page' : undefined"
            :class="{ selected: section.id === selected }"
            @click="emit('select', section.id)"
          >
            {{ section.title }}
          </button>
          <ul
            v-if="section.items?.length"
            class="items"
            @dragover="listDragOver($event, section)"
            @drop="listDrop($event, section)"
          >
            <li
              v-for="(item, at) in section.items"
              :key="item.id"
              :data-id="item.id"
              :draggable="canReorder(section, item)"
              :class="{
                dragging: itemDrag === item.id,
                'drop-before': itemTarget === item.id && !itemAfter,
                'drop-after': itemTarget === item.id && itemAfter,
              }"
              @dragstart="itemDragStart($event, item.id)"
              @dragend="itemDragEnd"
            >
              <button
                type="button"
                :aria-current="item.id === selected ? 'page' : undefined"
                :class="{ selected: item.id === selected, problem: item.problem }"
                @click="emit('select', item.id)"
                @keydown="itemKey($event, section, at)"
              >
                <span class="item-title">{{ item.title }}</span>
                <span v-if="item.hint" class="item-hint">{{ item.hint }}</span>
              </button>
            </li>
          </ul>
        </template>
      </div>
    </template>
    <p v-if="!groups.length" class="no-results" role="status">Нет подходящих разделов</p>
  </nav>
</template>

<style scoped>
.sidebar {
  padding: var(--sp-2);
  background: var(--theme-chrome, var(--bg-2));
  border-right: 1px solid var(--line);
}
.sidebar.plain {
  padding: 0;
  background: none;
  border-right: 0;
}
.plain-list {
  display: flex;
  flex-direction: column;
  padding-bottom: var(--sp-2);
}
.plain-row-wrap {
  display: flex;
  align-items: center;
  min-width: 0;
  transition: background var(--t-fast);
}
.plain-row-wrap:hover {
  background: var(--hover);
}
.plain-row-wrap.selected {
  background: var(--selection);
  box-shadow: inset 2px 0 0 var(--focus);
}
.plain-row {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  padding: 6px var(--sp-3);
  text-align: left;
  font-size: var(--fs-xs);
  color: var(--text-2);
}
.plain-row.selected {
  color: var(--text);
  font-weight: 500;
}
.row-icon {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--muted);
}
.row-icon.sub {
  width: 13px;
  height: 13px;
}
.plain-row.selected .row-icon,
.plain-subrow.selected .row-icon {
  color: var(--text);
}
.row-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.row-count {
  margin-left: auto;
  flex-shrink: 0;
  font: var(--fs-2xs) var(--mono);
  color: var(--faint);
}
.plain-chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 32px;
  margin-right: var(--sp-1);
  flex-shrink: 0;
  color: var(--faint);
}
.plain-chevron:hover {
  color: var(--text);
}
.plain-chevron .chevron {
  width: 13px;
  height: 13px;
  transition: transform var(--t-fast);
}
.plain-chevron .chevron.open {
  transform: rotate(90deg);
}
.plain-items {
  display: flex;
  flex-direction: column;
  margin: 0 0 var(--sp-1) var(--sp-3);
  padding: 0;
  border-left: 1px solid var(--line);
  list-style: none;
}
.plain-items li {
  position: relative;
}
.plain-items li[draggable="true"] {
  cursor: grab;
}
.plain-items li.dragging {
  cursor: grabbing;
  opacity: 0.45;
}
.plain-items li.drop-before::before,
.plain-items li.drop-after::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  background: var(--focus);
  pointer-events: none;
}
.plain-items li.drop-before::before {
  top: -1px;
}
.plain-items li.drop-after::after {
  bottom: -1px;
}
.plain-subrow {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 30px;
  padding: 5px var(--sp-3) 5px var(--sp-2);
  text-align: left;
  font-size: var(--fs-xs);
  color: var(--text-2);
  transition: background var(--t-fast);
}
.plain-subrow:hover {
  background: var(--hover);
  color: var(--text);
}
.plain-subrow.selected {
  background: var(--selection);
  color: var(--text);
  font-weight: 500;
  box-shadow: inset 2px 0 0 var(--focus);
}
.plain-subrow.problem .item-title::after {
  content: " •";
  color: var(--err);
}
.sidebar.plain .item-hint {
  font: var(--fs-2xs) var(--mono);
}
.sidebar.plain .no-results {
  margin: var(--sp-3);
}
.group + .group {
  margin-top: var(--sp-3);
}
.group h2 {
  margin: var(--sp-2);
  color: var(--faint);
  font-size: var(--fs-2xs);
  font-weight: 500;
}
.group button {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: var(--control-h);
  padding: var(--sp-1) var(--sp-2);
  border-radius: var(--r-sm);
  text-align: left;
  font-size: var(--fs-xs);
  color: var(--text-2);
}
.group button:hover {
  background: var(--hover);
}
.group button.selected {
  background: var(--selection);
  color: var(--text);
}
.items {
  display: grid;
  gap: 1px;
  margin: 0 0 var(--sp-1) var(--sp-3);
  padding: 0 0 0 var(--sp-2);
  border-left: 1px solid var(--line);
  list-style: none;
}
.items button {
  min-height: 26px;
  font-size: var(--fs-xs);
}
.items li {
  position: relative;
}
.items li[draggable="true"] {
  cursor: grab;
}
.items li.dragging {
  cursor: grabbing;
  opacity: 0.45;
}
.items li.drop-before::before,
.items li.drop-after::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  background: var(--focus);
  pointer-events: none;
}
.items li.drop-before::before {
  top: -1px;
}
.items li.drop-after::after {
  bottom: -1px;
}
.items button.problem .item-title::after {
  content: " •";
  color: var(--err);
}
.item-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.item-hint {
  margin-left: auto;
  padding-left: var(--sp-2);
  color: var(--faint);
  font-size: var(--fs-2xs);
  white-space: nowrap;
}
.no-results {
  color: var(--muted);
  font-size: var(--fs-xs);
  margin: var(--sp-2);
}
</style>
