<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiActionRow from "../../../common/ui/UiActionRow.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import UiPopupSurface from "../../../common/ui/UiPopupSurface.vue";
import type { DirectoryEntry } from "@ai-projector/core/modules/directories/index.ts";
import { useRouter } from "vue-router";
import { projectRoute } from "../../project/index.ts";
defineProps<{
  /** Id of the listbox; option ids are `${id}-${index}`. */
  id: string;
  heading: string;
  editing: boolean;
  remote?: boolean;
  entries: DirectoryEntry[];
  selected: number;
  loading: boolean;
  error: string;
  truncated: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ pick: [path: string] }>();
const router = useRouter();
function hrefOf(path: string) {
  return router.resolve(projectRoute(path)).href;
}
/** A modified click keeps the native link; a primary click stays in this surface. */
function activate(event: MouseEvent, path: string) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  event.preventDefault();
  emit("pick", path);
}
function keepFocus(event: PointerEvent) {
  if (event.button === 0) event.preventDefault();
}
</script>
<template>
  <UiPopupSurface border="line" radius="md" flow="column" class="dropdown">
    <div class="dropdown-heading u-truncate">{{ heading }}</div>
    <UiLoader v-if="loading" class="notice" size="sm">{{
      remote ? "Читаю репозитории…" : "Читаю папки…"
    }}</UiLoader>
    <p v-else-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-else-if="!entries.length" class="notice">
      {{
        remote
          ? "Подходящих репозиториев нет"
          : editing
            ? "Подходящих папок нет"
            : "Нет вложенных папок"
      }}
    </p>
    <div
      :id="id"
      role="listbox"
      :aria-label="remote ? 'Доступные репозитории' : 'Доступные папки'"
      class="options"
    >
      <UiActionRow
        v-for="(entry, index) in entries"
        :id="`${id}-${index}`"
        :key="entry.path"
        :href="hrefOf(entry.path)"
        class="option"
        interaction="item"
        :gap="2"
        justify="between"
        role="option"
        :aria-selected="selected === index"
        :class="{ selected: selected === index, highlighted: selected === index, busy }"
        :aria-disabled="busy || undefined"
        :title="entry.path"
        @pointerdown="keepFocus"
        @click="activate($event, entry.path)"
      >
        <UiInline :gap="2" class="u-truncate">
          <ProjectorIcon name="folder" aria-hidden="true" /><span class="u-truncate">{{
            entry.name
          }}</span>
        </UiInline>
        <ProjectorIcon name="chevron-right" aria-hidden="true" />
      </UiActionRow>
    </div>
    <p v-if="truncated" class="notice">
      {{
        remote ? "Первые 1000 репозиториев — уточните путь" : "Первые 1000 папок — уточните путь"
      }}
    </p>
  </UiPopupSurface>
</template>
<style scoped>
.dropdown {
  position: absolute;
  top: calc(100% + 5px);
  left: -1px;
  z-index: 30;
  width: min(640px, 100%);
  min-width: min(280px, 100%);
  padding: var(--sp-1);
}
.dropdown-heading {
  padding: var(--sp-2) var(--sp-2);
  font-size: var(--fs-2xs);
  color: var(--faint);
  border-bottom: 1px solid var(--line);
}
.options {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  max-height: min(320px, 45dvh);
  overflow-y: auto;
}
.option :deep(svg) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--faint);
}
.option :deep(svg:last-child) {
  margin-left: auto;
  width: 12px;
}
.option :deep(.u-truncate) {
  min-width: 0;
  flex: 1;
}
.option.busy {
  cursor: wait;
  opacity: 0.65;
}
.notice {
  margin: 0;
  padding: var(--sp-3) var(--sp-2);
  color: var(--faint);
}
.error {
  color: var(--err);
}
</style>
