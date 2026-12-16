<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import { useGitReview } from "../lib/git-review.ts";

defineProps<{ writable: boolean; available: boolean }>();
const { review, reviewCount, reviewLabel } = useGitReview();
</script>

<template>
  <div v-if="review && writable && available && reviewCount" class="review-summary">
    <button
      type="button"
      class="review-open"
      title="Открыть вкладку ревью"
      data-command="ide.review.open"
      @click="review.open()"
    >
      <ProjectorIcon name="message-square" class="review-icon" aria-hidden="true" />
      <span class="u-truncate">{{ reviewLabel }}</span>
    </button>
    <UiButton
      size="sm"
      appearance="quiet"
      class="review-send"
      title="Положить замечания в черновик чата агента"
      data-command="ide.review.toChat"
      @click="review.sendToChat()"
    >
      <ProjectorIcon name="message-square-share" class="review-send-icon" aria-hidden="true" />
      В чат
    </UiButton>
  </div>
</template>

<style scoped>
.review-summary {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  margin: 4px var(--sp-2) 2px;
  padding: 2px 4px 2px var(--sp-2);
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--line));
  border-left: 2px solid var(--accent);
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--accent) 7%, var(--bg-2));
}
.review-open {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 2px;
  text-align: left;
  font-size: var(--fs-xs);
  color: var(--text);
}
.review-open:hover {
  color: var(--accent);
}
.review-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
  color: var(--accent);
}
.review-send {
  min-height: 24px;
  padding: 0 7px;
  gap: 4px;
  flex-shrink: 0;
  font-size: var(--fs-2xs);
  color: var(--text-2);
}
.review-send-icon {
  width: 12px;
  height: 12px;
}
</style>
