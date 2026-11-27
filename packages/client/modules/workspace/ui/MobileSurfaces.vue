<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { computed } from "vue";
import { inboxAttention, useAgentActivity } from "../../agent/index.ts";

/** Навигация по поверхностям проекта на узком экране: файлы, редактор, терминалы. */
const props = defineProps<{
  terminals: boolean;
  surface: string;
  menuOpen?: boolean;
  inbox?: boolean;
}>();
defineEmits<{ command: [id: string, args?: unknown] }>();
const { items: agentActivity } = useAgentActivity();
const menuBadge = computed(
  () => (props.inbox && inboxAttention() > 0) || agentActivity.value.length > 0,
);
const entries = computed(() => [
  { id: "files", title: "Файлы", icon: "folder-tree" },
  { id: "editor", title: "Редактор", icon: "file-code" },
  ...(props.terminals ? [{ id: "terminal", title: "Терминалы", icon: "terminal" }] : []),
]);
</script>

<template>
  <nav class="mobile-surfaces" aria-label="Поверхности проекта">
    <button
      v-for="entry in entries"
      :key="entry.id"
      class="surface-tab"
      :class="{ active: surface === entry.id }"
      :aria-pressed="surface === entry.id"
      :aria-label="entry.title"
      :data-command="'ide.workbench.mobile.surface.show'"
      @click="$emit('command', 'ide.workbench.mobile.surface.show', { surface: entry.id })"
    >
      <ProjectorIcon :name="entry.icon" aria-hidden="true" />
      <span>{{ entry.title }}</span>
    </button>
    <span class="pill-divider" aria-hidden="true"></span>
    <button
      class="surface-tab action"
      aria-label="Быстро открыть файл"
      data-command="ide.workbench.file.quickOpen"
      @click="$emit('command', 'ide.workbench.file.quickOpen')"
    >
      <ProjectorIcon name="search" aria-hidden="true" />
    </button>
    <button
      class="surface-tab action"
      :class="{ active: menuOpen }"
      :aria-pressed="menuOpen"
      aria-haspopup="dialog"
      :aria-expanded="menuOpen"
      aria-label="Меню и индикаторы"
      title="Меню и индикаторы"
      data-command="ide.workbench.mobile.menu.toggle"
      @click="$emit('command', 'ide.workbench.mobile.menu.toggle')"
    >
      <ProjectorIcon name="menu" aria-hidden="true" />
      <i v-if="menuBadge" class="badge-dot" aria-hidden="true" />
    </button>
  </nav>
</template>

<style scoped>
/* Плавающая «пилюля» внизу, в зоне большого пальца: активный пункт раскрывается подписью */
.mobile-surfaces {
  grid-row: 4;
  grid-column: 1;
  justify-self: center;
  display: flex;
  align-items: center;
  gap: 2px;
  margin-top: var(--island-gap);
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: var(--r-full);
  background: var(--bg);
  box-shadow: var(--shadow-popover);
}
.surface-tab {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  height: 34px;
  min-width: 40px;
  padding-inline: 11px;
  justify-content: center;
  border-radius: var(--r-full);
  color: var(--muted);
  font-size: var(--fs-xs);
  transition:
    background var(--t-fast),
    color var(--t-fast);
}
.surface-tab svg {
  width: 17px;
  height: 17px;
  flex: none;
}
.surface-tab span {
  display: none;
}
.surface-tab.active {
  background: var(--active);
  color: var(--text);
  padding-inline: 14px;
}
.surface-tab.active span {
  display: inline;
}
.surface-tab.action {
  position: relative;
  inline-size: 40px;
  padding-inline: 0;
  color: var(--text-2);
}
.badge-dot {
  position: absolute;
  top: 7px;
  right: 8px;
  width: 6px;
  height: 6px;
  border-radius: var(--r-full);
  background: var(--accent);
  pointer-events: none;
}
.surface-tab.action.active {
  inline-size: 40px;
  padding-inline: 0;
}
.pill-divider {
  flex: none;
  width: 1px;
  height: 18px;
  margin-inline: 1px 0;
  background: var(--line);
}
</style>
