<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  WorkflowRun,
  WorkflowStepRecord,
} from "@ai-projector/core/modules/workflows/index.ts";
import {
  formatWorkflowDuration,
  formatWorkflowTokens,
  stepStatusLabel,
} from "../model/presentation.ts";

const props = defineProps<{ run: WorkflowRun }>();
const agents = computed(() => props.run.steps.filter((step) => step.kind === "agent"));
const running = (step: WorkflowStepRecord) =>
  step.endedAt == null &&
  props.run.endedAt == null &&
  (step.status === "running" || step.status === "needs-user");
const now = ref(Date.now());
watch(
  () => agents.value.some(running),
  (active, _, cleanup) => {
    if (!active) return;
    now.value = Date.now();
    const timer = setInterval(() => {
      now.value = Date.now();
    }, 1000);
    cleanup(() => clearInterval(timer));
  },
  { immediate: true },
);

function duration(step: WorkflowStepRecord) {
  const end = step.endedAt ?? (running(step) ? now.value : props.run.endedAt);
  return end == null ? "—" : formatWorkflowDuration(step.startedAt, end);
}
const price = new Intl.NumberFormat("ru", { maximumSignificantDigits: 6 });
</script>
<template>
  <section v-for="step in agents" :key="step.id" class="workflow-agent" :aria-label="step.label">
    <header>
      <strong>{{ step.label }}</strong>
      <span>{{ duration(step) }}</span>
    </header>
    <div class="identity">
      <span v-if="step.agent?.role">Роль · {{ step.agent.role }}</span>
      <span v-if="step.agent?.backend">{{ step.agent.backend }}</span>
      <code v-if="step.usage?.model">{{ step.usage.model }}</code>
    </div>
    <div>
      {{ stepStatusLabel(step.status) }}
      <template v-if="running(step) && step.agent?.operation">
        · {{ step.agent.operation }}</template
      >
    </div>
    <div
      v-if="
        step.usage?.totalTokens != null || step.usage?.costUsd != null || step.agent?.sessionCost
      "
    >
      <span v-if="step.usage?.totalTokens != null"
        >Токены · {{ formatWorkflowTokens(step.usage.totalTokens) }}</span
      >
      <span v-if="step.usage?.costUsd != null"
        >Стоимость · {{ price.format(step.usage.costUsd) }} USD</span
      >
      <span v-else-if="step.agent?.sessionCost"
        >За сессию · {{ price.format(step.agent.sessionCost.amount) }}
        {{ step.agent.sessionCost.currency }}</span
      >
    </div>
    <ul v-if="step.agent?.files.length" aria-label="Изменённые файлы">
      <li v-for="path in step.agent.files" :key="path"><code>{{ path }}</code></li>
    </ul>
  </section>
</template>
<style scoped>
.workflow-agent {
  display: grid;
  gap: var(--sp-2);
  min-width: 0;
  padding: var(--sp-3);
  border: 1px solid var(--border, rgba(128, 128, 128, 0.35));
  border-radius: 6px;
  overflow-wrap: anywhere;
}
header,
div {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-1) var(--sp-3);
}
header {
  justify-content: space-between;
  font-variant-numeric: tabular-nums;
}
.identity {
  color: var(--muted);
}
ul {
  margin: 0;
  padding-inline-start: 1.25em;
  max-height: 10em;
  overflow: auto;
}
</style>
