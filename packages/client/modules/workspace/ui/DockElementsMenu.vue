<script setup lang="ts">
import { computed, inject, shallowRef, useId } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import type { IconName } from "../../../common/icons/registry.ts";
import UiButton from "../../../common/ui/UiButton.vue";
import UiIsland from "../../../common/ui/UiIsland.vue";
import UiIslandHeader from "../../../common/ui/UiIslandHeader.vue";
import UiIslandLabel from "../../../common/ui/UiIslandLabel.vue";
import { useCommandScope } from "../../../common/utilities/commands.ts";
import { useIslandMenu } from "../../../common/utilities/island-menu.ts";
import {
  DOCK_ACTION_DELEGATES,
  useDockCatalog,
  type DockActionDelegate,
  type DockItem,
} from "../lib/dock-items.ts";
import { dockItemId } from "../lib/dock-layout.ts";
import { useHiddenActions } from "../lib/hidden-actions.ts";

export interface SidebarElementItem {
  id: string;
  title: string;
  icon: IconName;
  command?: string;
}

const ELEMENTS_ID = dockItemId("elements");

const props = withDefaults(
  defineProps<{
    inbox?: boolean;
    sidebarItems: SidebarElementItem[];
    openSection?: (id: string) => void;
  }>(),
  { inbox: true },
);
const emit = defineEmits<{ command: [id: string, args?: unknown] }>();

const catalog = useDockCatalog();
const visibility = useHiddenActions();
const delegates = inject(DOCK_ACTION_DELEGATES, shallowRef(new Map<string, DockActionDelegate>()));

const isSidebarHidden = (id: string) => visibility.hidden.value.includes(`sidebar:${id}`);
const hiddenUsage = computed(() =>
  catalog.available(props.inbox).filter((item) => !item.action && catalog.layout.isHidden(item.id)),
);
const hiddenActions = computed(() =>
  catalog
    .available(props.inbox)
    .filter(
      (item) => item.action && item.action.hideable !== false && catalog.layout.isHidden(item.id),
    ),
);
const hiddenSidebar = computed(() => props.sidebarItems.filter((item) => isSidebarHidden(item.id)));
const hiddenCount = computed(
  () => hiddenUsage.value.length + hiddenActions.value.length + hiddenSidebar.value.length,
);

const menu = useIslandMenu({
  anchor: () => (catalog.alignOfItem(ELEMENTS_ID) === "start" ? "left" : "right"),
  placement: () => (catalog.edgeOfItem(ELEMENTS_ID) === "bottom" ? "above" : "below"),
  initialFocus: ".hidden-row button",
  ignore: [".island"],
});
const commands = useCommandScope(`dockElements:${useId()}`, () => ({ surface: "workbench" }));
commands.scope.registerCommand({
  id: "ide.workbench.dock.settings.toggle",
  title: "Скрытые элементы",
  description:
    "Открывает единое меню скрытых элементов: индикаторы, кнопки панелей и разделы боковых полос.",
  run: () => void menu.toggle(),
});

function delegateOf(item: DockItem): DockActionDelegate | undefined {
  return item.action ? delegates.value.get(item.action.id) : undefined;
}
function showDockItem(item: DockItem) {
  emit("command", "ide.workbench.dock.item.visibility.set", { item: item.id, visible: true });
}
function runDockItem(item: DockItem) {
  menu.close(false);
  if (item.action?.command) emit("command", item.action.command);
  else if (!item.action) emit("command", "ide.workbench.analytics.open");
}
function showSidebarSection(item: SidebarElementItem) {
  emit("command", "ide.workbench.section.visibility.set", { section: item.id, visible: true });
}
function openSidebarSection(item: SidebarElementItem) {
  menu.close(false);
  if (item.command) emit("command", item.command);
  else props.openSection?.(item.id);
}
function triggerDelegate(event: MouseEvent) {
  const container = event.currentTarget as HTMLElement | null;
  const target = event.target as HTMLElement | null;
  if (!container || target?.closest("button, a, [role='button']")) return;
  container.querySelector<HTMLElement>("button, a, [role='button']")?.click();
}
</script>

<template>
  <span :ref="menu.trigger" class="elements-trigger">
    <UiButton
      shape="icon"
      size="sm"
      :title="hiddenCount > 0 ? `Скрытые элементы (${hiddenCount})` : 'Скрытые элементы'"
      aria-label="Скрытые элементы"
      aria-haspopup="dialog"
      :aria-expanded="menu.open.value"
      data-command="ide.workbench.dock.settings.toggle"
      @click="commands.run('ide.workbench.dock.settings.toggle')"
    >
      <ProjectorIcon name="menu" aria-hidden="true" />
      <span v-if="hiddenCount > 0" class="hidden-dot" aria-hidden="true" />
    </UiButton>
  </span>
  <UiIsland :menu="menu" label="Скрытые элементы" :width="280">
    <UiIslandHeader class="island-head" aria-label="Закрыть" @click="menu.toggle(false)">
      <span>Скрытые элементы</span><ProjectorIcon name="menu" aria-hidden="true" />
    </UiIslandHeader>
    <p v-if="catalog.layout.error.value" class="error" role="alert">
      {{ catalog.layout.error.value }}
    </p>
    <p v-if="!hiddenCount" class="empty">Скрытых элементов нет</p>
    <template v-if="hiddenUsage.length">
      <UiIslandLabel divided>Индикаторы</UiIslandLabel>
      <div class="hidden-list" role="group" aria-label="Индикаторы">
        <div v-for="item in hiddenUsage" :key="item.id" class="hidden-row" :data-item="item.id">
          <button type="button" class="hidden-open" @click="runDockItem(item)">
            <ProjectorIcon :name="item.icon" aria-hidden="true" />
            <span class="hidden-name">{{ item.title }}</span>
          </button>
          <UiButton
            shape="icon"
            size="sm"
            :title="`Показать «${item.title}»`"
            :aria-label="`Показать «${item.title}»`"
            data-command="ide.workbench.dock.item.visibility.set"
            @click="showDockItem(item)"
          >
            <ProjectorIcon name="eye" aria-hidden="true" />
          </UiButton>
        </div>
      </div>
    </template>
    <template v-if="hiddenActions.length">
      <UiIslandLabel divided>Кнопки и виджеты</UiIslandLabel>
      <div class="hidden-list" role="group" aria-label="Кнопки и виджеты">
        <div v-for="item in hiddenActions" :key="item.id" class="hidden-row" :data-item="item.id">
          <div v-if="delegateOf(item)" class="hidden-delegate" @click="triggerDelegate">
            <component
              :is="delegateOf(item)!.component"
              v-bind="delegateOf(item)!.props?.()"
              @command="(id: string, args?: unknown) => emit('command', id, args)"
            />
            <span class="hidden-label">{{ item.title }}</span>
          </div>
          <button v-else type="button" class="hidden-open" @click="runDockItem(item)">
            <ProjectorIcon :name="item.icon" aria-hidden="true" />
            <span class="hidden-name">{{ item.title }}</span>
          </button>
          <UiButton
            shape="icon"
            size="sm"
            :title="`Показать «${item.title}»`"
            :aria-label="`Показать «${item.title}»`"
            data-command="ide.workbench.dock.item.visibility.set"
            @click="showDockItem(item)"
          >
            <ProjectorIcon name="eye" aria-hidden="true" />
          </UiButton>
        </div>
      </div>
    </template>
    <template v-if="hiddenSidebar.length">
      <UiIslandLabel divided>Боковые панели</UiIslandLabel>
      <div class="hidden-list" role="group" aria-label="Боковые панели">
        <div
          v-for="item in hiddenSidebar"
          :key="item.id"
          class="hidden-row"
          :data-section="item.id"
        >
          <button type="button" class="hidden-open" @click="openSidebarSection(item)">
            <ProjectorIcon :name="item.icon" aria-hidden="true" />
            <span class="hidden-name">{{ item.title }}</span>
          </button>
          <UiButton
            shape="icon"
            size="sm"
            :title="`Показать «${item.title}»`"
            :aria-label="`Показать «${item.title}»`"
            data-command="ide.workbench.section.visibility.set"
            @click="showSidebarSection(item)"
          >
            <ProjectorIcon name="eye" aria-hidden="true" />
          </UiButton>
        </div>
      </div>
    </template>
  </UiIsland>
</template>

<style scoped>
.elements-trigger {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
}
.elements-trigger :deep(button) {
  position: relative;
}
.elements-trigger :deep(svg) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}
.hidden-dot {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 5px;
  height: 5px;
  border-radius: var(--r-full);
  background: var(--accent);
  pointer-events: none;
}
.hidden-list {
  display: flex;
  flex-direction: column;
}
.hidden-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-1);
  border-radius: var(--r-md);
}
.hidden-row:hover {
  background: var(--hover);
}
.hidden-open,
.hidden-delegate {
  display: flex;
  flex: 1;
  align-items: center;
  gap: var(--sp-2);
  min-width: 0;
  min-height: 28px;
  padding: var(--sp-1);
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text);
  font-size: var(--fs-xs);
  text-align: left;
  cursor: pointer;
}
.hidden-delegate {
  padding-block: 0;
}
.hidden-open > svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--muted);
}
.hidden-name,
.hidden-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-size: var(--fs-xs);
}
.empty {
  margin: var(--sp-3);
  color: var(--muted);
  font-size: var(--fs-xs);
}
.error {
  margin: var(--sp-2);
  color: var(--err);
}
</style>
