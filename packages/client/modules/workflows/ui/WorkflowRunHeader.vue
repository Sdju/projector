<script setup lang="ts">
import { computed } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiStat from "../../../common/ui/UiStat.vue";
import type {
  WorkflowRun,
  WorkflowStepRecord,
} from "@ai-projector/core/modules/workflows/index.ts";
import {
  formatWorkflowDuration,
  formatWorkflowTime,
  formatWorkflowTokens,
  runStatusTone,
  workflowBadgeTone as badgeTone,
} from "../model/presentation.ts";
import { statusLabel } from "../model/store.ts";

const props = defineProps<{
  run: WorkflowRun;
  busy: boolean;
  resumeTarget: WorkflowStepRecord | undefined;
  runIsLive: boolean;
}>();
const emit = defineEmits<{
  openWorkflow: [workflowId: string, title?: string];
  openRun: [runId: string, title?: string];
  stop: [];
  resume: [fromStepId?: string];
  delete: [];
}>();

const doneStepCount = computed(
  () => props.run.steps.filter((step) => step.status === "done").length,
);
const progress = computed(() =>
  props.run.steps.length ? Math.round((doneStepCount.value / props.run.steps.length) * 100) : 0,
);
const totalTokens = computed(() =>
  props.run.steps.reduce((total, step) => total + (step.usage?.totalTokens ?? 0), 0),
);
const durationLabel = computed(() =>
  props.run.startedAt ? formatWorkflowDuration(props.run.startedAt, props.run.endedAt) : "—",
);
</script>

<template>
  <header class="wf-run-header" :class="`is-${runStatusTone(run.status)}`">
    <div class="wf-run-main">
      <div class="wf-run-symbol"><ProjectorIcon name="workflow" /></div>
      <div class="wf-run-title-wrap">
        <div class="wf-run-kicker">
          <UiBadge :tone="badgeTone(runStatusTone(run.status))">{{
            statusLabel(run.status)
          }}</UiBadge>
          <UiBadge mono>#{{ run.id.slice(0, 6) }}</UiBadge>
          <UiBadge v-if="run.slot" tone="info">{{ run.slot }}</UiBadge>
        </div>
        <h2>{{ run.workflowTitle }}</h2>
        <p class="wf-run-subtitle">
          {{ run.workflowId }}
          <template v-if="run.parentRunId">
            · вызван из
            <button type="button" class="wf-inline-link" @click="emit('openRun', run.parentRunId)">
              #{{ run.parentRunId.slice(0, 6) }}
            </button>
            <template v-if="run.parentStepId"> / {{ run.parentStepId }}</template>
          </template>
          <template v-if="run.resumedFromRunId">
            · повтор из #{{ run.resumedFromRunId.slice(0, 6) }}
            <template v-if="run.resumedFromStepId"> / {{ run.resumedFromStepId }}</template>
          </template>
        </p>
      </div>
    </div>
    <div class="wf-tab-actions">
      <UiButton size="sm" @click="emit('openWorkflow', run.workflowId, run.workflowTitle)">
        <ProjectorIcon name="workflow" />Описание workflow
      </UiButton>
      <UiButton v-if="runIsLive" size="sm" tone="danger" :busy="busy" @click="emit('stop')">
        <ProjectorIcon name="square" />Остановить
      </UiButton>
      <UiButton
        v-if="resumeTarget && (run.status === 'running' || run.status === 'queued')"
        size="sm"
        :busy="busy"
        :title="`Остановить запуск и повторить ноду «${resumeTarget.label}»`"
        @click="emit('resume', resumeTarget.id)"
      >
        <ProjectorIcon name="rotate-ccw" />Остановить и повторить этап
      </UiButton>
      <template v-if="!runIsLive">
        <UiButton
          v-if="resumeTarget"
          size="sm"
          appearance="solid"
          :busy="busy"
          :title="`Повторить ноду «${resumeTarget.label}» и все следующие`"
          @click="emit('resume', resumeTarget.id)"
        >
          <ProjectorIcon name="rotate-ccw" />Повторить последний этап
        </UiButton>
        <UiButton
          size="sm"
          :appearance="resumeTarget ? 'outline' : 'solid'"
          :busy="busy"
          @click="emit('resume')"
        >
          <ProjectorIcon name="rotate-cw" />Запустить снова
        </UiButton>
        <UiButton size="sm" tone="muted" :busy="busy" @click="emit('delete')">
          <ProjectorIcon name="trash-2" />Удалить
        </UiButton>
      </template>
    </div>
  </header>

  <section class="wf-run-stats" aria-label="Сводка запуска">
    <UiStat
      label="Ноды"
      :value="`${doneStepCount} / ${run.steps.length}`"
      :hint="run.steps.length ? `${progress}% завершено` : 'Ожидание первой ноды'"
    />
    <UiStat label="Длительность" :value="durationLabel" />
    <UiStat label="Создан" :value="formatWorkflowTime(run.createdAt)" />
    <UiStat
      label="Токены"
      :value="formatWorkflowTokens(totalTokens)"
      :hint="totalTokens ? 'по всем LLM-нодам' : 'модели не использовались'"
    />
  </section>

  <div class="wf-run-progress">
    <div
      class="wf-run-progress-track"
      role="progressbar"
      aria-label="Завершённые ноды"
      :aria-valuenow="progress"
      aria-valuemin="0"
      aria-valuemax="100"
    >
      <span :class="`is-${runStatusTone(run.status)}`" :style="{ width: `${progress}%` }" />
    </div>
    <span>{{ doneStepCount }} из {{ run.steps.length }}</span>
  </div>
</template>

<style scoped>
.wf-run-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-4);
  flex-wrap: wrap;
  padding: var(--sp-4);
  border: 1px solid var(--line-strong);
  border-radius: var(--r-lg);
  background: linear-gradient(120deg, var(--bg-2), var(--bg));
}
.wf-run-header.is-success {
  border-color: color-mix(in srgb, var(--run) 45%, var(--line));
}
.wf-run-header.is-warning {
  border-color: color-mix(in srgb, var(--warn) 55%, var(--line));
}
.wf-run-header.is-danger {
  border-color: color-mix(in srgb, var(--err) 50%, var(--line));
}
.wf-run-main,
.wf-run-kicker,
.wf-tab-actions {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.wf-run-main {
  align-items: flex-start;
  gap: var(--sp-3);
  min-width: 0;
}
.wf-run-symbol {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  flex-shrink: 0;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-lg);
  background: var(--active);
  color: var(--accent);
}
.wf-run-symbol svg {
  width: 21px;
  height: 21px;
}
.wf-run-title-wrap {
  min-width: 0;
}
.wf-run-title-wrap h2 {
  margin: 0;
  margin-top: var(--sp-2);
  color: var(--text);
  font-size: var(--fs-lg);
  line-height: 1.25;
}
.wf-run-subtitle {
  margin: var(--sp-1) 0 0;
  color: var(--muted);
  font: var(--fs-xs) var(--mono);
  overflow-wrap: anywhere;
}
.wf-inline-link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.wf-inline-link:hover {
  opacity: 0.85;
}
.wf-run-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--sp-2);
}
.wf-run-stats > * {
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.wf-run-progress {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.wf-run-progress-track {
  height: 4px;
  flex: 1;
  overflow: hidden;
  border-radius: var(--r-full);
  background: var(--bg-3);
}
.wf-run-progress-track > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--info);
  transition: width var(--t-base);
}
.wf-run-progress-track > span.is-success {
  background: var(--run);
}
.wf-run-progress-track > span.is-warning {
  background: var(--warn);
}
.wf-run-progress-track > span.is-danger {
  background: var(--err);
}
@media (max-width: 850px) {
  .wf-run-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 560px) {
  .wf-run-header {
    padding: var(--sp-3);
  }
  .wf-run-stats {
    grid-template-columns: 1fr;
  }
}
</style>
