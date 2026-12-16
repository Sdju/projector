<script setup lang="ts" generic="T extends string">
import UiEmpty from "../../../common/ui/UiEmpty.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import UiScrollArea from "../../../common/ui/UiScrollArea.vue";
import UiSidebarHeader from "./UiSidebarHeader.vue";

/**
 * Collapsible sidebar list: title with count, status filter, async states and the next-page button.
 * Rows belong to the owner through the default slot; the shell keeps behaviour and styles equal.
 */
defineProps<{
  title: string;
  count: number;
  open: boolean;
  /** Status filter; omit it for a plain list without tabs. */
  filters?: Array<{ value: T; label: string }>;
  current?: T;
  loading: boolean;
  loadingMore: boolean;
  error: string;
  hasMore: boolean;
  /** What the list contains: «issues», «pipelines»; used in loading and empty texts. */
  noun: string;
  filterLabel?: string;
  /** IDE command id advertised on the toggle for the command palette. */
  toggleCommand?: string;
}>();
const emit = defineEmits<{ toggle: []; filter: [value: T]; more: [] }>();
</script>

<template>
  <UiScrollArea class="side-content list-section">
    <UiSidebarHeader :title="title" :count="count" />
    <UiScrollArea v-show="open" class="block-body">
      <div v-if="filters?.length" class="state-filter-bar">
        <div
          class="state-filter"
          role="group"
          :aria-label="`${filterLabel ?? 'Состояние'}: ${noun}`"
        >
          <button
            v-for="option in filters"
            :key="option.value"
            type="button"
            :class="{ active: current === option.value }"
            :aria-pressed="current === option.value"
            @click="emit('filter', option.value)"
          >
            {{ option.label }}
          </button>
        </div>
      </div>
      <UiLoader v-if="loading" class="list-loader">загрузка: {{ noun }}…</UiLoader>
      <UiMessage v-else-if="error" variant="note" tone="danger" role="alert">{{ error }}</UiMessage>
      <UiEmpty v-else-if="!count" density="compact" align="start">Нет: {{ noun }}</UiEmpty>
      <ul v-else class="list">
        <slot />
      </ul>
      <button
        v-if="hasMore && !loading"
        type="button"
        class="more"
        :disabled="loadingMore"
        @click="emit('more')"
      >
        {{ loadingMore ? "загрузка…" : "Показать ещё" }}
      </button>
    </UiScrollArea>
  </UiScrollArea>
</template>

<style scoped>
.list-section {
  display: flex;
  flex-direction: column;
}
.list-loader {
  padding: var(--sp-2) var(--sp-3);
}
.state-filter-bar {
  padding: var(--sp-2) var(--sp-3);
}
.state-filter {
  display: flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.state-filter button {
  flex: 1;
  min-width: 0;
  padding: 3px var(--sp-2);
  border: 0;
  border-radius: var(--r-sm);
  color: var(--muted);
  font-size: var(--fs-2xs);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.state-filter button:hover {
  color: var(--text);
}
.state-filter button.active {
  color: var(--text);
  background: var(--active);
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.more {
  margin: var(--sp-2) var(--sp-3);
  padding: var(--sp-2);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  color: var(--muted);
  font-size: var(--fs-xs);
}
.more:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--line-strong);
}
.more:disabled {
  opacity: 0.6;
}
</style>
