<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
defineProps<{ open: boolean; command: string; title: string }>();
defineEmits<{ toggle: [] }>();
</script>
<template>
  <div class="head">
    <button class="toggle" :aria-expanded="open" :data-command="command" @click="$emit('toggle')">
      <ProjectorIcon name="chevron-right" class="chevron" :class="{ open }" aria-hidden="true" />
      <h3>{{ title }}</h3>
      <slot name="summary" />
    </button>
    <slot />
  </div>
</template>
<style scoped>
.head {
  /* Заголовок остаётся на виду при прокрутке списка. */
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--popup-surface-tint, var(--bg-sunken));
  backdrop-filter: var(--popup-surface-filter, none);
  display: flex;
  align-items: center;
  padding-right: var(--sp-3);
}
.toggle {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px var(--sp-3) 4px 8px;
  text-align: left;
}
h3 {
  margin: 0;
  font-size: var(--fs-2xs);
  letter-spacing: var(--track-label);
  text-transform: uppercase;
  font-weight: 500;
  color: var(--muted);
}
.chevron {
  width: 12px;
  height: 12px;
  color: var(--faint);
}
.chevron.open {
  transform: rotate(90deg);
}
</style>
