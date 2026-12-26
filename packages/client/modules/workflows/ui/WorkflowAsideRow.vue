<script setup lang="ts">
defineProps<{
  title: string;
  subtitle?: string;
}>();
const emit = defineEmits<{ click: [MouseEvent] }>();
</script>

<template>
  <div class="wf-aside-row is-clickable" @click="emit('click', $event)">
    <slot name="leading" />
    <div class="wf-aside-row-main">
      <div class="wf-aside-row-title">
        <span class="wf-aside-row-title-text">{{ title }}</span>
        <slot name="badges" />
      </div>
      <div v-if="$slots.subtitle || subtitle" class="wf-aside-row-sub">
        <slot name="subtitle">{{ subtitle }}</slot>
      </div>
    </div>
    <div v-if="$slots.actions" class="wf-aside-row-actions" @click.stop>
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.wf-aside-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 6px var(--sp-3);
  transition: background var(--t-fast);
}
.wf-aside-row.is-clickable {
  cursor: pointer;
}
.wf-aside-row.is-clickable:hover {
  background: var(--hover);
}
.wf-aside-row :deep(.wf-aside-icon) {
  color: var(--muted);
  flex-shrink: 0;
}
.wf-aside-row-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.wf-aside-row-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text);
}
.wf-aside-row-title-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wf-aside-row-sub {
  font-size: var(--fs-2xs);
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.wf-aside-row-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
</style>
