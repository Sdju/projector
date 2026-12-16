<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";

defineProps<{
  title: string;
  description: string;
  isWorkflow: boolean;
  hasForm: boolean;
}>();
</script>

<template>
  <div class="chip-preview">
    <span class="preview-label">На стартовом экране:</span>
    <span class="preview-chip" :title="description.trim() || undefined">
      <ProjectorIcon
        :name="isWorkflow ? 'waypoints' : hasForm ? 'layout-template' : 'sparkles'"
        class="preview-icon"
        aria-hidden="true"
      />
      <span>{{ title.trim() || "Название пресета" }}</span>
    </span>
  </div>
</template>

<style scoped>
.chip-preview {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.preview-label {
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.preview-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--line);
  border-radius: var(--r-full);
  background: var(--bg-3);
  color: var(--text);
  font-size: var(--fs-xs);
}
.preview-icon {
  width: 13px;
  height: 13px;
  color: var(--muted);
}
</style>
