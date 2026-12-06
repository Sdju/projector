<script setup lang="ts">
import ProjectorIcon from "../icons/ProjectorIcon.vue";

/** Standard collapsible (or static) section inside a sidebar panel. */
withDefaults(
  defineProps<{
    title: string;
    count?: number | string;
    open?: boolean;
    collapsible?: boolean;
    bordered?: boolean;
    toggleCommand?: string;
  }>(),
  { open: true, collapsible: true, bordered: false },
);
const emit = defineEmits<{ toggle: [] }>();
</script>

<template>
  <section class="ui-sidebar-section" :class="{ bordered }">
    <div class="section-head">
      <button
        v-if="collapsible"
        type="button"
        class="section-toggle"
        :aria-expanded="open"
        :data-command="toggleCommand"
        @click="emit('toggle')"
      >
        <ProjectorIcon name="chevron-right" class="chevron" :class="{ open }" aria-hidden="true" />
        <span class="label">{{ title }}</span>
        <span v-if="count !== undefined && count !== '' && count !== 0" class="count">{{
          count
        }}</span>
      </button>
      <div v-else class="section-toggle static">
        <span class="label">{{ title }}</span>
        <span v-if="count !== undefined && count !== '' && count !== 0" class="count">{{
          count
        }}</span>
      </div>
      <div v-if="$slots.actions" class="section-actions">
        <slot name="actions" />
      </div>
    </div>
    <div v-show="!collapsible || open" class="section-body">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.ui-sidebar-section {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.ui-sidebar-section.bordered {
  border-top: 1px solid var(--line);
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-1);
  min-height: 28px;
  padding: 2px var(--sp-2) 2px var(--sp-3);
}
.section-toggle {
  flex: 1;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 0;
  text-align: left;
  color: var(--muted);
  font-size: var(--fs-2xs);
  letter-spacing: var(--track-label);
  text-transform: uppercase;
  font-weight: 500;
}
.section-toggle:not(.static):hover {
  color: var(--text);
}
.chevron {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
  transition: transform var(--t-fast);
}
.chevron.open {
  transform: rotate(90deg);
}
.label {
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
.section-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.section-body {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
</style>
