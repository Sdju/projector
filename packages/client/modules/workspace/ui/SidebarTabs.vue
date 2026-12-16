<script setup lang="ts">
import { computed, ref } from "vue";
import ContextMenu from "../../../common/ui/ContextMenu.vue";
import type { ContextMenuItem } from "../../../common/ui/context-menu.ts";
import { useCommandScope } from "../../../common/utilities/commands.ts";
import { useIslandMenu } from "../../../common/utilities/island-menu.ts";
import { useHiddenActions } from "../lib/hidden-actions.ts";
import type { SidebarLayout, SidebarSide } from "../lib/sidebar-layout.ts";
import type { SidebarItem } from "../lib/sidebar-item.ts";
import {
  buildSidebarTabGroups,
  PROJECT_SETTINGS_SIDEBAR_ITEM,
  sidebarVisibilityKey,
} from "../lib/sidebar-tabs.ts";
import SidebarSectionPicker from "./SidebarSectionPicker.vue";
import SidebarRail from "./SidebarRail.vue";

export type { SidebarItem } from "../lib/sidebar-item.ts";

const props = defineProps<{
  section: string;
  side: SidebarSide;
  layout: SidebarLayout;
  items: SidebarItem[];
  /** Вертикальная полоса-остров слева от панели; без неё — горизонтальные вкладки (мобильный вид). */
  vertical?: boolean;
  /** Панель раздела свёрнута: активный раздел не подсвечивается. */
  collapsed?: boolean;
  /** У проекта есть свои настройки: кнопка стоит на полосе разделов. */
  projectSettings?: boolean;
  /** Название полосы разделов для экранных дикторов. */
  label?: string;
  /** Separate command scopes for the left sidebar and the right rail on one page. */
  scopeId?: string;
  /** The section is reloading: the mobile refresh button shows a spinner. */
  refreshing?: boolean;
  /** Command of the refresh button in the compact (non-rail) bar. */
  refreshCommand?: string;
}>();
const emit = defineEmits<{
  "update:section": [section: string];
  command: [id: string, args?: unknown];
}>();

// Compact view: one titled picker instead of a row of bare icons.
const picker = useIslandMenu({
  anchor: "left",
  initialFocus: [".sidebar-section-item.selected", ".sidebar-section-item"],
  items: ".sidebar-section-item",
});
const visibility = useHiddenActions();
const oppositeSide = computed(() => (props.side === "left" ? "right" : "left"));
const groups = computed(() =>
  buildSidebarTabGroups(props.items, props.layout, !!props.vertical, visibility.hidden.value),
);
const ordered = computed(() => groups.value.flatMap((group) => group.items));
const hasProjectSettingsSection = computed(() =>
  props.items.some((item) => item.id === "settings:project"),
);
const showProjectSettings = computed(
  () =>
    !!props.projectSettings &&
    !hasProjectSettingsSection.value &&
    !visibility.hidden.value.includes(sidebarVisibilityKey(PROJECT_SETTINGS_SIDEBAR_ITEM.id)),
);
const current = computed(() => ordered.value.find((item) => item.id === props.section));
const otherBadges = computed(() =>
  ordered.value.some((item) => item.id !== props.section && item.badge),
);

const commands = useCommandScope(props.scopeId ?? "sidebar-sections", () => ({
  surface: "workbench",
}));
commands.scope.registerCommand({
  id: "ide.workbench.section.picker.toggle",
  title: "Открыть или закрыть выбор раздела",
  description:
    "Показывает список разделов проекта (файлы, поиск, Git и другие) в мобильной боковой панели.",
  enabled: () => !props.vertical,
  run: () => void picker.toggle(),
});

const sectionMenu = ref<InstanceType<typeof ContextMenu>>();
const menuTarget = ref<SidebarItem>();
const menuItems = computed<ContextMenuItem[]>(() => {
  const item = menuTarget.value;
  if (!item) return [];
  const runSectionCommand = (command: string, args: Record<string, unknown>) => {
    emit("command", command, args);
  };
  return [
    ...(props.layout.canMove(item.id, oppositeSide.value)
      ? [
          {
            id: "section.move",
            label: `Переместить ${oppositeSide.value === "right" ? "вправо" : "влево"}`,
            command: "ide.workbench.section.move",
            args: { from: item.id, side: oppositeSide.value },
            run: () =>
              runSectionCommand("ide.workbench.section.move", {
                from: item.id,
                side: oppositeSide.value,
              }),
          },
        ]
      : []),
    ...(props.layout.canAlign(item.id)
      ? [
          {
            id: "section.align",
            label: props.layout.alignOf(item.id) === "start" ? "Вниз" : "Наверх",
            icon: props.layout.alignOf(item.id) === "start" ? "arrow-down" : "arrow-up",
            command: "ide.workbench.section.align",
            args: {
              section: item.id,
              align: props.layout.alignOf(item.id) === "start" ? "end" : "start",
            },
            run: () =>
              runSectionCommand("ide.workbench.section.align", {
                section: item.id,
                align: props.layout.alignOf(item.id) === "start" ? "end" : "start",
              }),
          },
        ]
      : []),
    {
      id: "section.hide",
      label: `Скрыть «${item.title}»`,
      icon: "eye-off",
      command: "ide.workbench.section.visibility.set",
      args: { section: item.id, visible: false },
      run: () =>
        runSectionCommand("ide.workbench.section.visibility.set", {
          section: item.id,
          visible: false,
        }),
    },
    ...(item.closable
      ? [
          {
            id: "section.close",
            label: `Закрыть «${item.title}»`,
            icon: "x",
            command: "ide.workbench.section.close",
            args: { section: item.id },
            run: () => runSectionCommand("ide.workbench.section.close", { section: item.id }),
          },
        ]
      : []),
  ];
});
function openSectionMenu(event: MouseEvent, item: SidebarItem) {
  if (!props.vertical) return;
  event.preventDefault();
  event.stopPropagation();
  menuTarget.value = item;
  void sectionMenu.value?.open(event, event.currentTarget as HTMLElement);
}
function choose(item: SidebarItem) {
  picker.close();
  if (item.command) emit("command", item.command);
  else emit("update:section", item.id);
}
function runPickerCommand(id: string) {
  picker.close();
  emit("command", id);
}
function runCommand(id: string, args?: unknown) {
  emit("command", id, args);
}
</script>

<template>
  <SidebarSectionPicker
    v-if="!vertical"
    :picker="picker"
    :label="label"
    :section="section"
    :ordered="ordered"
    :current="current"
    :other-badges="otherBadges"
    :refreshing="refreshing"
    :refresh-command="refreshCommand"
    :project-settings="projectSettings && !hasProjectSettingsSection"
    @toggle="commands.run('ide.workbench.section.picker.toggle')"
    @choose="choose"
    @command="runPickerCommand"
  />
  <SidebarRail
    v-else
    :section="section"
    :side="side"
    :layout="layout"
    :groups="groups"
    :collapsed="collapsed"
    :label="label"
    :show-project-settings="showProjectSettings"
    :settings-item="PROJECT_SETTINGS_SIDEBAR_ITEM"
    @command="runCommand"
    @select="(id) => emit('update:section', id)"
    @section-menu="openSectionMenu"
  />
  <ContextMenu ref="sectionMenu" :items="menuItems" label="Действия раздела" />
</template>
