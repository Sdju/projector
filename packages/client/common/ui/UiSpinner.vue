<script setup lang="ts">
import ProjectorIcon from "../icons/ProjectorIcon.vue";
defineProps<{ label?: string }>();
</script>

<template>
  <ProjectorIcon
    name="loader-circle"
    class="ui-spinner"
    :role="label ? 'img' : undefined"
    :aria-hidden="label ? undefined : true"
    :aria-label="label"
  />
</template>

<style scoped>
/* Block: inline SVG sits on the baseline and looks shifted down. Rotate around the SVG box. */
.ui-spinner {
  display: block;
  animation: ui-spin 1s linear infinite;
}
@keyframes ui-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .ui-spinner {
    animation: none;
  }
}
</style>
