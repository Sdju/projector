<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import { useGitReview } from "../lib/git-review.ts";

defineProps<{ writable: boolean; available: boolean; changesCount: number }>();
const { review, reviewCount, reviewAgentRunning, reviewLabel, runAgentReview } = useGitReview();
</script>

<template>
  <template v-if="writable && available && review">
    <UiButton
      shape="icon"
      size="sm"
      appearance="quiet"
      class="review-agent-trigger"
      :busy="reviewAgentRunning"
      :disabled="!changesCount || reviewAgentRunning"
      title="Запустить ревью изменений агентом"
      aria-label="Запустить ревью изменений агентом"
      data-command="ide.review.agent.run"
      @click="runAgentReview"
    >
      <ProjectorIcon name="sparkles" class="review-trigger-icon" aria-hidden="true" />
    </UiButton>
    <UiButton
      size="sm"
      appearance="quiet"
      class="review-trigger"
      :class="{ 'has-comments': reviewCount > 0 }"
      :title="reviewCount ? `Открыть вкладку ревью (${reviewLabel})` : 'Открыть вкладку ревью'"
      data-command="ide.review.open"
      @click="review.open()"
    >
      <ProjectorIcon name="message-square" class="review-trigger-icon" aria-hidden="true" />
      <span>Ревью</span>
      <span v-if="reviewCount" class="review-badge">{{ reviewCount }}</span>
    </UiButton>
  </template>
</template>

<style scoped>
.review-trigger {
  min-height: 24px;
  padding: 0 7px;
  gap: 5px;
  color: var(--muted);
}
.review-agent-trigger {
  color: var(--muted);
}
.review-agent-trigger:hover:not(:disabled) {
  color: var(--accent);
}
.review-trigger.has-comments {
  color: var(--accent);
}
.review-trigger-icon {
  width: 13px;
  height: 13px;
}
.review-badge {
  font: var(--fs-2xs) var(--mono);
}
</style>
