<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import { computed } from "vue";
import { statusLabel } from "../../../../workflows/index.ts";
import type { ReviewSession } from "../lib/review-session.ts";

const props = defineProps<{
  review: ReviewSession;
  run: (id: string, args?: unknown) => unknown;
}>();

const activeStep = computed(() => {
  const steps = props.review.agentRun.value?.steps;
  if (!steps?.length) return undefined;
  return (
    steps.find((step) => step.status === "needs-user" || step.status === "running") ?? steps.at(-1)
  );
});
const agentStatusText = computed(() => {
  const run = props.review.agentRun.value;
  return run ? statusLabel(run.status) : "";
});
</script>

<template>
  <section v-if="review.agentRunning.value" class="agent-banner running" aria-live="polite">
    <div class="agent-banner-copy">
      <div class="agent-banner-title">
        <ProjectorIcon name="sparkles" class="btn-icon" aria-hidden="true" />
        <span>{{ review.agentRun.value?.workflowTitle || "Ревью изменений агентом" }}</span>
        <span class="agent-status-pill">{{ agentStatusText }}</span>
      </div>
      <p v-if="activeStep" class="agent-banner-text">{{ activeStep.label }}</p>
    </div>
    <div class="agent-banner-actions">
      <UiButton
        size="sm"
        appearance="quiet"
        data-command="ide.review.workflow.open"
        @click="run('ide.review.workflow.open')"
      >
        Открыть запуск
      </UiButton>
      <UiButton
        size="sm"
        appearance="quiet"
        tone="danger"
        data-command="ide.review.agent.stop"
        @click="run('ide.review.agent.stop')"
      >
        Остановить
      </UiButton>
    </div>
  </section>

  <section v-else-if="review.agentError.value" class="agent-banner error" role="alert">
    <div class="agent-banner-copy">
      <div class="agent-banner-title">
        <ProjectorIcon name="circle-alert" class="btn-icon" aria-hidden="true" />
        <span>Ревью агентом не завершено</span>
      </div>
      <p class="agent-banner-text">{{ review.agentError.value }}</p>
    </div>
    <div v-if="review.agentRun.value" class="agent-banner-actions">
      <UiButton
        size="sm"
        appearance="quiet"
        data-command="ide.review.workflow.open"
        @click="run('ide.review.workflow.open')"
      >
        Открыть запуск
      </UiButton>
    </div>
  </section>

  <section v-else-if="review.agentSummary.value" class="agent-banner summary">
    <div class="agent-banner-copy">
      <div class="agent-banner-title">
        <ProjectorIcon name="sparkles" class="btn-icon" aria-hidden="true" />
        <span>Резюме агента</span>
      </div>
      <p class="agent-banner-text">{{ review.agentSummary.value }}</p>
    </div>
    <div v-if="review.agentRun.value" class="agent-banner-actions">
      <UiButton
        size="sm"
        appearance="quiet"
        data-command="ide.review.workflow.open"
        @click="run('ide.review.workflow.open')"
      >
        Запуск
      </UiButton>
    </div>
  </section>
</template>

<style scoped>
.agent-banner {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin-bottom: var(--sp-3);
  padding: 10px var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.agent-banner.running {
  border-color: color-mix(in srgb, var(--info) 40%, var(--line));
  background: color-mix(in srgb, var(--info) 6%, var(--bg-2));
}
.agent-banner.error {
  border-color: color-mix(in srgb, var(--err) 45%, var(--line));
  background: color-mix(in srgb, var(--err) 7%, var(--bg-2));
}
.agent-banner.summary {
  border-color: color-mix(in srgb, var(--accent) 30%, var(--line));
  background: color-mix(in srgb, var(--accent) 5%, var(--bg-2));
}
.agent-banner-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.agent-banner-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text);
}
.agent-banner.error .agent-banner-title {
  color: var(--err);
}
.agent-status-pill {
  padding: 1px 6px;
  border-radius: var(--r-full);
  background: color-mix(in srgb, var(--info) 16%, transparent);
  color: var(--info);
  font-size: var(--fs-2xs);
  font-weight: 400;
}
.agent-banner-text {
  margin: 0;
  font-size: var(--fs-xs);
  line-height: var(--lh);
  color: var(--text-2);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.agent-banner-actions {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
}
.btn-icon {
  width: 13px;
  height: 13px;
}
</style>
