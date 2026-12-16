<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import type { WorkflowRun } from "@ai-projector/core/modules/workflows/index.ts";

defineProps<{
  pending: NonNullable<WorkflowRun["pending"]>;
  busy: boolean;
}>();
const emit = defineEmits<{ answer: [value: string] }>();
const answerInput = defineModel<string>("answerInput", { default: "" });
</script>

<template>
  <section v-if="pending" class="wf-ask-card">
    <div class="wf-ask-icon"><ProjectorIcon name="message-circle-question" /></div>
    <div class="wf-ask-content">
      <div class="wf-ask-heading">
        <div>
          <span class="wf-eyebrow">Выполнение приостановлено</span>
          <h3>Нужен ваш ответ</h3>
        </div>
        <UiBadge tone="warning" mono>{{ pending.stepId }}</UiBadge>
      </div>
      <p class="wf-ask-prompt">{{ pending.prompt }}</p>
      <div v-if="pending.options?.length" class="wf-ask-row">
        <UiButton
          v-for="opt in pending.options"
          :key="opt.id"
          appearance="solid"
          size="sm"
          :busy="busy"
          @click="emit('answer', opt.id)"
        >
          {{ opt.label }}
        </UiButton>
      </div>
      <div v-else class="wf-ask-row">
        <UiControl
          v-model="answerInput"
          appearance="inset"
          grow
          :placeholder="pending.placeholder || 'Введите ответ…'"
          aria-label="Ответ на вопрос workflow"
          @keydown.enter="emit('answer', answerInput)"
        />
        <UiButton appearance="solid" size="sm" :busy="busy" @click="emit('answer', answerInput)">
          Ответить и продолжить
        </UiButton>
      </div>
    </div>
  </section>
</template>

<style scoped>
.wf-ask-card {
  display: flex;
  gap: var(--sp-3);
  padding: var(--sp-4);
  border: 1px solid color-mix(in srgb, var(--warn) 60%, var(--line));
  border-radius: var(--r-lg);
  background: color-mix(in srgb, var(--warn) 8%, var(--bg-2));
}
.wf-ask-icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--warn) 15%, transparent);
  color: var(--warn);
}
.wf-ask-icon svg {
  width: 19px;
  height: 19px;
}
.wf-ask-content {
  display: grid;
  gap: var(--sp-3);
  min-width: 0;
  flex: 1;
}
.wf-ask-heading {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: var(--sp-2);
}
.wf-ask-heading h3 {
  margin: 2px 0 0;
  color: var(--text);
  font-size: var(--fs-md);
}
.wf-ask-prompt {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-sm);
  line-height: var(--lh);
  white-space: pre-wrap;
}
.wf-ask-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.wf-ask-row .ui-control {
  flex: 1;
}
@media (max-width: 560px) {
  .wf-ask-card {
    padding: var(--sp-3);
    flex-direction: column;
  }
}
</style>
