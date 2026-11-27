<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { computed } from "vue";
import { fullscreenAvailable, usePwa } from "../../pwa/index.ts";

/** Навигация по поверхностям проекта на узком экране: файлы, редактор, терминалы. */
const props = defineProps<{ terminals: boolean; surface: string }>();
defineEmits<{ command: [id: string, args?: unknown] }>();
const canFullscreen = fullscreenAvailable();
const { fullscreen } = usePwa();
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
      v-if="canFullscreen"
      class="surface-tab action"
      :class="{ active: fullscreen }"
      :aria-pressed="fullscreen"
      :aria-label="fullscreen ? 'Выйти из полного экрана' : 'На весь экран'"
      title="Полноэкранный режим"
      data-command="ide.workbench.fullscreen.toggle"
      @click="$emit('command', 'ide.workbench.fullscreen.toggle')"
    >
      <ProjectorIcon :name="fullscreen ? 'minimize' : 'maximize'" aria-hidden="true" />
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
  inline-size: 40px;
  padding-inline: 0;
  color: var(--text-2);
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
