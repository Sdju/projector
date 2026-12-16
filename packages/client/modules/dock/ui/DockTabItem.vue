<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiSpinner from "../../../common/ui/UiSpinner.vue";
import type { DockTab } from "../lib/tab-commands.ts";

defineProps<{
  tab: DockTab;
  active: boolean;
  disabled?: boolean;
  editing: boolean;
  dragging: boolean;
  dropBefore: boolean;
  dropAfter: boolean;
}>();
const draft = defineModel<string>("draft", { default: "" });
const emit = defineEmits<{
  "context-menu": [event: MouseEvent, tab: DockTab];
  "drag-start": [event: DragEvent, id: string];
  "drag-over": [event: DragEvent, id: string];
  drop: [event: DragEvent, id: string];
  "drag-end": [];
  "middle-click": [event: MouseEvent, id: string];
  select: [id: string];
  dblclick: [tab: DockTab];
  "focus-tab": [id: string];
  navigate: [event: KeyboardEvent, id: string];
  close: [id: string];
  "finish-rename": [save: boolean];
}>();
</script>

<template>
  <div
    class="workspace-tab"
    :class="{
      selected: active,
      dirty: tab.dirty,
      saving: tab.saving,
      error: tab.error,
      preview: tab.preview,
      dragging,
      'drop-before': dropBefore,
      'drop-after': dropAfter,
    }"
    :draggable="!disabled && !editing"
    @contextmenu.stop="emit('context-menu', $event, tab)"
    @dragstart.stop="emit('drag-start', $event, tab.id)"
    @dragover.stop="emit('drag-over', $event, tab.id)"
    @drop.stop="emit('drop', $event, tab.id)"
    @dragend="emit('drag-end')"
    @mousedown="$event.button === 1 && $event.preventDefault()"
    @auxclick="emit('middle-click', $event, tab.id)"
  >
    <UiControl
      v-if="editing"
      v-model="draft"
      class="tab-rename"
      maxlength="80"
      aria-label="Название вкладки"
      @keydown.enter.prevent="emit('finish-rename', true)"
      @keydown.esc.prevent.stop="emit('finish-rename', false)"
      @blur="emit('finish-rename', true)"
      @mousedown.stop
      @click.stop
      @dblclick.stop
    />
    <button
      v-else
      class="tab-label"
      role="tab"
      :aria-selected="active"
      :tabindex="active ? 0 : -1"
      :title="tab.title ?? tab.label"
      @focus="emit('focus-tab', tab.id)"
      @click="emit('select', tab.id)"
      @dblclick="emit('dblclick', tab)"
      @keydown="emit('navigate', $event, tab.id)"
    >
      <slot name="icon" :tab="tab" /><span class="u-truncate">{{ tab.label }}</span>
    </button>
    <button
      class="tab-close"
      :disabled="disabled"
      :title="`Закрыть ${tab.label}`"
      :aria-label="`Закрыть ${tab.label}`"
      @click.stop="emit('close', tab.id)"
      @dblclick.stop
    >
      <span
        v-if="tab.dirty || tab.saving"
        class="tab-state"
        :class="{ spinning: tab.saving }"
        role="status"
        :aria-label="
          tab.saving ? 'Сохраняется' : tab.error ? 'Не удалось сохранить' : 'Не сохранено'
        "
      >
        <UiSpinner v-if="tab.saving" />
      </span>
      <ProjectorIcon
        name="x"
        class="close-icon"
        :class="{ 'has-state': tab.dirty || tab.saving }"
        aria-hidden="true"
      />
    </button>
  </div>
</template>

<style scoped>
.workspace-tab {
  position: relative;
  display: flex;
  align-items: center;
  flex-shrink: 1;
  min-width: 90px;
  max-width: 240px;
  border-right: 1px solid var(--line);
  border-top: 2px solid transparent;
  padding: 0 8px 0 12px;
  gap: 10px;
  user-select: none;
}
.workspace-tab:hover {
  background: var(--bg-2);
}
[data-theme-effects] .workspace-tab:hover {
  background: var(--hover);
}
.workspace-tab.selected {
  border-top-color: var(--focus);
  background: var(--bg);
}
[data-theme-effects] .workspace-tab.selected {
  background: var(--active);
}
.tab-label {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 100%;
  flex: 1;
  text-align: left;
  font-size: var(--fs-xs);
  color: var(--muted);
}
.selected .tab-label {
  color: var(--text);
}
.workspace-tab.preview .tab-label {
  font-style: italic;
}
.tab-close {
  position: relative;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  padding: 4px;
  border-radius: var(--r-sm);
  color: var(--faint);
  opacity: 0;
}
.tab-state {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text);
  position: absolute;
}
.error .tab-state {
  background: var(--err);
}
.tab-state.spinning {
  display: grid;
  width: 12px;
  height: 12px;
  background: transparent;
  place-items: center;
}
.tab-close .tab-state svg {
  width: 12px;
  height: 12px;
}
.close-icon.has-state {
  visibility: hidden;
}
.tab-close:hover .close-icon.has-state {
  visibility: visible;
}
.tab-close:hover .tab-state:not(.spinning) {
  visibility: hidden;
}
.saving .tab-close:hover .close-icon {
  visibility: hidden;
}
.dirty .tab-close,
.saving .tab-close {
  opacity: 1;
}
.tab-close svg {
  width: 14px;
  height: 14px;
}
.workspace-tab:hover .tab-close,
.workspace-tab:focus-within .tab-close,
.selected .tab-close {
  opacity: 1;
}
.tab-close:hover:not(:disabled) {
  background: var(--active);
  color: var(--text);
}
.tab-label:focus-visible,
.tab-close:focus-visible {
  outline-offset: -2px;
}
.dragging {
  opacity: 0.45;
}
.drop-before::before,
.drop-after::after {
  content: "";
  position: absolute;
  top: -2px;
  bottom: 0;
  width: 2px;
  background: var(--focus);
  pointer-events: none;
  z-index: 1;
}
.drop-before::before {
  left: 0;
}
.drop-after::after {
  right: 0;
}
.tab-rename {
  width: 150px;
  min-width: 0;
  height: 26px;
  padding: 2px 5px;
  border: 1px solid var(--focus);
  border-radius: var(--r-sm);
  font-size: var(--fs-xs);
  background: var(--bg);
  color: var(--text);
}
@media (hover: none) {
  .tab-close {
    opacity: 1;
  }
}
@media (max-width: 700px) {
  .tab-close {
    min-width: 36px;
    min-height: 40px;
    opacity: 1;
  }
  .workspace-tab {
    gap: var(--sp-1);
    padding-right: var(--sp-1);
  }
}
</style>
