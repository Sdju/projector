<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import { UiSidebarHeader } from "../../../../sidebar/index.ts";

defineProps<{
  waiting: number;
  hasAcknowledgeable: boolean;
  summary: Array<{ key: string; text: string; count?: number; alert?: boolean }>;
  footnote: string;
}>();
const emit = defineEmits<{ readAll: [] }>();
</script>

<template>
  <UiSidebarHeader title="Работы" :count="waiting || undefined">
    <template #actions>
      <UiButton
        v-if="hasAcknowledgeable"
        shape="icon"
        size="sm"
        title="Прочитать всё"
        aria-label="Прочитать всё"
        data-command="ide.inbox.read.all"
        @click="emit('readAll')"
      >
        <ProjectorIcon name="check-check" aria-hidden="true" />
      </UiButton>
    </template>
  </UiSidebarHeader>
  <div v-if="summary.length || footnote" class="status-bar">
    <p v-if="summary.length" class="counts">
      <template v-for="(part, index) in summary" :key="part.key">
        <span v-if="index">·</span>
        <span :class="{ alert: part.alert }">{{ part.text }}</span>
      </template>
    </p>
    <p v-if="footnote" class="footnote">{{ footnote }}</p>
  </div>
</template>

<style scoped>
.status-bar {
  display: grid;
  gap: 2px;
  min-width: 0;
  padding: var(--sp-2) var(--sp-3);
}
.counts {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.counts .alert {
  color: var(--warn);
}
.footnote {
  margin: 0;
  color: var(--faint);
  font-size: var(--fs-2xs);
}
</style>
