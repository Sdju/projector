<script setup lang="ts">
import { computed } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import { failureTitle, isAgentFailure } from "@ai-projector/core/modules/agent-failure/index.ts";
import type { AgentTurn } from "../../agent-core/index.ts";

const props = defineProps<{
  turn: AgentTurn;
  busy: boolean;
  last: boolean;
  readonly: boolean;
  /** The chat will continue this answer when its quota resets. */
  resumeScheduled?: boolean;
}>();
const emit = defineEmits<{ quotaResume: []; retry: [] }>();

const failure = computed(() =>
  isAgentFailure(props.turn.failureInfo) ? props.turn.failureInfo : undefined,
);
const failureText = computed(() => failure.value?.message ?? props.turn.failure ?? "");
const failureTitleText = computed(() => (failure.value ? failureTitle(failure.value) : ""));
/** Only a quota with a future reset shows a time; a passed one is retryable as usual. */
const quotaUntil = computed(() => {
  const resetAt = failure.value?.resetAt;
  if (failure.value?.class !== "usage_limit" || resetAt === undefined || resetAt <= Date.now())
    return "";
  return new Date(resetAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
});
/** A manual repeat is hidden only when the provider explicitly said it cannot work. */
const mayRetry = computed(() => failure.value?.retryable !== false);
</script>

<template>
  <div v-if="turn.failure" class="turn-failure" role="alert">
    <ProjectorIcon name="circle-alert" aria-hidden="true" />
    <div class="turn-failure-body">
      <p v-if="failureTitleText" class="turn-failure-title">
        {{ failureTitleText
        }}<span v-if="quotaUntil">
          · {{ resumeScheduled ? "продолжу в" : "до" }} {{ quotaUntil }}</span
        >
      </p>
      <p class="turn-failure-text">{{ failureText }}</p>
      <a
        v-if="failure?.action"
        :href="failure.action.url"
        target="_blank"
        rel="noopener noreferrer"
        >{{ failure.action.label }}</a
      >
    </div>
    <UiButton
      v-if="quotaUntil"
      size="sm"
      :title="
        resumeScheduled
          ? 'Отменить автоматическое продолжение после сброса квоты'
          : 'Продолжить разговор, когда провайдер снова разрешит запросы'
      "
      @click="emit('quotaResume')"
    >
      {{ resumeScheduled ? "Отменить продолжение" : "Продолжить после сброса" }}
    </UiButton>
    <UiButton
      v-if="last && !busy && !readonly && mayRetry"
      size="sm"
      title="Повторить запрос с начала; изменённые файлы не откатываются"
      @click="emit('retry')"
    >
      Повторить
    </UiButton>
  </div>
</template>

<style scoped>
.turn-failure {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-2);
  margin-top: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid color-mix(in srgb, var(--err) 40%, var(--bg-2));
  border-radius: var(--r-lg);
  background: color-mix(in srgb, var(--err) 10%, var(--theme-inset-background, var(--bg-2)));
  color: var(--err);
  font-size: var(--fs-sm);
  line-height: 1.6;
}
.turn-failure > svg {
  width: 16px;
  height: 16px;
  margin-top: 2px;
  flex-shrink: 0;
}
.turn-failure-text {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.turn-failure-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.turn-failure-title {
  margin: 0;
  font-weight: 600;
}
.turn-failure button {
  flex-shrink: 0;
}
</style>
