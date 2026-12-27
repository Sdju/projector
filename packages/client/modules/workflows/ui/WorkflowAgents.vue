<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  WorkflowRun,
  WorkflowStepRecord,
  WorkflowStepStatus,
} from "@ai-projector/core/modules/workflows/index.ts";
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiCard } from "../../ui/UiCard/index.ts";
import { UiInline } from "../../ui/UiInline/index.ts";
import { UiStack } from "../../ui/UiStack/index.ts";
import { UiBadge } from "../../ui/UiBadge/index.ts";
import { UiStatusDot } from "../../ui/UiStatusDot/index.ts";
import {
  formatWorkflowDuration,
  formatWorkflowTokens,
  stepStatusLabel,
  stepStatusTone,
  workflowBadgeTone,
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

function dotTone(status: WorkflowStepStatus) {
  const tone = stepStatusTone(status);
  if (tone === "success" || tone === "danger" || tone === "warning") return tone;
  return "muted";
}

const price = new Intl.NumberFormat("ru", { maximumSignificantDigits: 6 });
</script>
<template>
  <UiStack v-if="agents.length" :gap="2" role="region" aria-label="Шаги агентов">
    <UiInline>
      <span class="agents-eyebrow">
        <ProjectorIcon name="bot" aria-hidden="true" />
        Исполнители
      </span>
      <UiBadge mono>{{ agents.length }}</UiBadge>
    </UiInline>
    <UiCard
      v-for="step in agents"
      :key="step.id"
      class="workflow-agent"
      :class="`is-${stepStatusTone(step.status)}`"
      :aria-label="step.label"
    >
      <header>
        <UiInline wrap class="agent-title">
          <UiStatusDot
            as="i"
            :tone="dotTone(step.status)"
            :size="7"
            :class="{ 'is-pulsing': step.status === 'running' }"
          />
          <strong>{{ step.label }}</strong>
          <UiBadge :tone="workflowBadgeTone(stepStatusTone(step.status))">{{
            stepStatusLabel(step.status)
          }}</UiBadge>
        </UiInline>
        <span class="agent-duration">{{ duration(step) }}</span>
      </header>

      <div
        v-if="
          step.agent?.role ||
          step.agent?.backend ||
          step.usage?.model ||
          (running(step) && step.agent?.operation)
        "
        class="identity"
      >
        <span v-if="step.agent?.role" class="meta-chip">Роль · {{ step.agent.role }}</span>
        <span v-if="step.agent?.backend" class="meta-chip">{{ step.agent.backend }}</span>
        <code v-if="step.usage?.model" class="model-chip">{{ step.usage.model }}</code>
        <span v-if="running(step) && step.agent?.operation" class="operation-chip">
          {{ step.agent.operation }}
        </span>
      </div>

      <div
        v-if="
          step.usage?.totalTokens != null || step.usage?.costUsd != null || step.agent?.sessionCost
        "
        class="usage"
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

      <ul v-if="step.agent?.files.length" class="agent-files" aria-label="Изменённые файлы">
        <li v-for="path in step.agent.files" :key="path">
          <ProjectorIcon name="file-code" aria-hidden="true" />
          <code>{{ path }}</code>
        </li>
      </ul>
    </UiCard>
  </UiStack>
</template>
<style scoped>
.agents-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--muted);
  font-size: var(--fs-2xs);
  font-weight: 600;
  letter-spacing: var(--track-label);
  text-transform: uppercase;
}
.agents-eyebrow svg {
  width: 13px;
  height: 13px;
}
.workflow-agent {
  min-width: 0;
  overflow-wrap: anywhere;
  transition: border-color var(--t-fast);
}
.workflow-agent.is-active {
  border-color: color-mix(in srgb, var(--info) 45%, var(--line));
}
.workflow-agent.is-warning {
  border-color: color-mix(in srgb, var(--warn) 45%, var(--line));
}
.workflow-agent.is-danger {
  border-color: color-mix(in srgb, var(--err) 45%, var(--line));
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-1) var(--sp-3);
}
.agent-title {
  min-width: 0;
}
.agent-title strong {
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 600;
}
.agent-duration {
  color: var(--muted);
  font: var(--fs-xs) var(--mono);
  font-variant-numeric: tabular-nums;
}
.is-pulsing {
  background: var(--info);
  animation: agent-dot-pulse 1.4s ease-in-out infinite;
}
.identity,
.usage {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px var(--sp-2);
  font-size: var(--fs-2xs);
  color: var(--muted);
}
.meta-chip {
  color: var(--text-2);
}
.meta-chip + .meta-chip::before {
  content: "·";
  margin-right: var(--sp-2);
  color: var(--faint);
}
.model-chip {
  padding: 1px 6px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--theme-raised-background, var(--bg-3));
  color: var(--text-2);
  font: var(--fs-2xs) var(--mono);
}
.operation-chip {
  color: var(--info);
  font-family: var(--mono);
}
.usage {
  font-variant-numeric: tabular-nums;
}
.agent-files {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: var(--sp-2) 0 0;
  border-top: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  list-style: none;
  max-height: 10rem;
  overflow: auto;
}
.agent-files li {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 2px 7px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--theme-raised-background, var(--bg-3));
  color: var(--text-2);
  font-size: var(--fs-2xs);
}
.agent-files svg {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--muted);
}
.agent-files code {
  font-family: var(--mono);
  overflow-wrap: anywhere;
}
@keyframes agent-dot-pulse {
  50% {
    opacity: 0.35;
  }
}
@media (prefers-reduced-motion: reduce) {
  .is-pulsing {
    animation: none;
  }
}
</style>
