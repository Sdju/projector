<script setup lang="ts">
import UiSectionRefresh from "./UiSectionRefresh.vue";

/** Standard top header of a sidebar panel: uppercase label, muted mono count, inline actions. */
withDefaults(
  defineProps<{
    title?: string;
    count?: number | string;
    refresh?: boolean;
  }>(),
  { refresh: true },
);
</script>

<template>
  <header class="ui-sidebar-header">
    <span class="title">
      <slot name="title">
        <span v-if="title" class="title-text">{{ title }}</span>
      </slot>
      <span v-if="count !== undefined && count !== '' && count !== 0" class="count">{{
        count
      }}</span>
    </span>
    <div v-if="$slots.actions || refresh" class="actions">
      <slot name="actions" />
      <UiSectionRefresh v-if="refresh" />
    </div>
  </header>
</template>

<style scoped>
.ui-sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  flex-shrink: 0;
  min-height: 36px;
  padding: 4px var(--sp-2) 4px var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: var(--fs-2xs);
  letter-spacing: var(--track-label);
  text-transform: uppercase;
  font-weight: 500;
  color: var(--muted);
}
.title-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.count {
  flex-shrink: 0;
  font: var(--fs-2xs) var(--mono);
  letter-spacing: 0;
  color: var(--faint);
}
.actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
</style>
