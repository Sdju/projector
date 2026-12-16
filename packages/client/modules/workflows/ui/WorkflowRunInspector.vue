<script setup lang="ts">
import { computed } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import type { WorkflowRun } from "@ai-projector/core/modules/workflows/index.ts";
import {
  formatWorkflowDuration,
  formatWorkflowTime,
  formatWorkflowTokens,
  missingOutputHint,
  stepInputView,
  stepStatusHint,
  stepStatusLabel,
  stepStatusTone,
  workflowBadgeTone as badgeTone,
  workflowKindPresentation,
} from "../model/presentation.ts";
import WorkflowDataView from "./WorkflowDataView.vue";

const props = defineProps<{
  run: WorkflowRun;
  stepId: string | undefined;
  busy: boolean;
  runIsLive: boolean;
}>();
const emit = defineEmits<{
  selectStep: [id: string];
  openRun: [runId: string, title?: string];
  openJob: [jobId: string];
  resume: [fromStepId?: string];
}>();

const selectedStep = computed(() => props.run.steps.find((step) => step.id === props.stepId));
const selectedStepIterations = computed(() => {
  const step = selectedStep.value;
  const steps = props.run.steps;
  if (!step || !steps) return [];
  const match = /^(.+\/)iter-(\d+)\/(.+)$/.exec(step.id);
  if (!match) return [];
  const [, prefix, , relPath] = match;
  const items: { iter: number; stepId: string; status: string }[] = [];
  for (const candidate of steps) {
    if (!candidate.id.startsWith(`${prefix}iter-`) || !candidate.id.endsWith(`/${relPath}`)) {
      continue;
    }
    const iterStr = candidate.id.slice(
      `${prefix}iter-`.length,
      candidate.id.length - relPath.length - 1,
    );
    const iter = Number(iterStr);
    if (Number.isFinite(iter)) {
      items.push({ iter, stepId: candidate.id, status: candidate.status });
    }
  }
  return items.length > 1 ? items.sort((a, b) => a.iter - b.iter) : [];
});
const selectedStepIndex = computed(() =>
  selectedStep.value ? (props.run.steps.indexOf(selectedStep.value) ?? -1) + 1 : 0,
);
const selectedKind = computed(() =>
  selectedStep.value ? workflowKindPresentation[selectedStep.value.kind] : undefined,
);
const selectedStepInput = computed(() =>
  selectedStep.value ? stepInputView(selectedStep.value, props.run.input) : undefined,
);
</script>

<template>
  <section v-if="selectedStep && selectedKind" class="wf-card wf-inspector">
    <div class="wf-inspector-head">
      <div class="wf-inspector-title">
        <span class="wf-eyebrow">Нода {{ selectedStepIndex }} из {{ run.steps.length }}</span>
        <div class="wf-inspector-title-row">
          <h3>{{ selectedStep.label }}</h3>
          <UiBadge :tone="badgeTone(stepStatusTone(selectedStep.status))">{{
            stepStatusLabel(selectedStep.status)
          }}</UiBadge>
          <UiBadge v-if="selectedStep.cached" tone="info">Из кэша</UiBadge>
        </div>
        <code class="wf-step-id">{{ selectedStep.id }}</code>
        <div v-if="selectedStepIterations.length" class="wf-iter-switcher">
          <span class="wf-iter-label">Итерация:</span>
          <UiButton
            v-for="item in selectedStepIterations"
            :key="item.stepId"
            size="sm"
            :appearance="item.stepId === selectedStep.id ? 'solid' : 'outline'"
            @click="emit('selectStep', item.stepId)"
          >
            #{{ item.iter }}
          </UiButton>
        </div>
      </div>
      <div class="wf-tab-actions">
        <UiButton
          v-if="selectedStep.childRunId"
          size="sm"
          @click="emit('openRun', selectedStep.childRunId, selectedStep.label)"
        >
          <ProjectorIcon name="waypoints" />Открыть запуск
        </UiButton>
        <UiButton v-if="selectedStep.jobId" size="sm" @click="emit('openJob', selectedStep.jobId)">
          <ProjectorIcon name="bot" />Задание агента
        </UiButton>
        <UiButton
          size="sm"
          :busy="busy"
          :title="
            runIsLive
              ? 'Остановить текущий запуск и начать новый с этой ноды'
              : 'Новый запуск с этой ноды; предыдущие готовые ноды берутся из кэша'
          "
          @click="emit('resume', selectedStep.id)"
        >
          <ProjectorIcon name="rotate-ccw" />{{
            runIsLive ? "Остановить и повторить отсюда" : "Повторить отсюда"
          }}
        </UiButton>
      </div>
    </div>

    <div class="wf-step-explanation" :class="`is-${stepStatusTone(selectedStep.status)}`">
      <ProjectorIcon :name="selectedKind.icon" />
      <div>
        <strong>{{ selectedKind.label }}</strong>
        <p>{{ selectedKind.description }}</p>
        <p class="wf-step-state-hint">{{ stepStatusHint(selectedStep) }}</p>
      </div>
    </div>

    <dl class="wf-step-facts">
      <div>
        <dt>Начата</dt>
        <dd>{{ formatWorkflowTime(selectedStep.startedAt) }}</dd>
      </div>
      <div>
        <dt>Длительность</dt>
        <dd>{{ formatWorkflowDuration(selectedStep.startedAt, selectedStep.endedAt) }}</dd>
      </div>
      <div v-if="selectedStep.childWorkflowId">
        <dt>Workflow</dt>
        <dd>{{ selectedStep.childWorkflowId }}</dd>
      </div>
      <div v-if="selectedStep.usage?.model">
        <dt>Модель</dt>
        <dd>{{ selectedStep.usage.model }}</dd>
      </div>
      <div v-if="selectedStep.usage?.thinking">
        <dt>Размышления</dt>
        <dd>{{ selectedStep.usage.thinking }}</dd>
      </div>
      <div v-if="selectedStep.dependsOn?.length">
        <dt>Зависит от</dt>
        <dd>{{ selectedStep.dependsOn.join(", ") }}</dd>
      </div>
      <div v-if="selectedStep.usage?.totalTokens">
        <dt>Токены</dt>
        <dd>{{ formatWorkflowTokens(selectedStep.usage.totalTokens) }}</dd>
      </div>
    </dl>

    <div v-if="selectedStep.error" class="wf-notice is-danger" role="alert">
      <ProjectorIcon name="circle-alert" />
      <div>
        <strong>Ошибка ноды</strong>
        <p>{{ selectedStep.error }}</p>
      </div>
    </div>

    <div class="wf-io-grid">
      <section class="wf-io-card">
        <WorkflowDataView
          v-if="selectedStepInput && selectedStepInput.source !== 'missing'"
          :title="selectedStepInput.title"
          :description="selectedStepInput.description"
          :value="selectedStepInput.value"
        />
        <div v-else class="wf-io-empty">
          <ProjectorIcon name="corner-down-right" />
          <strong>Вход не зафиксирован</strong>
          <p>{{ selectedStepInput?.hint }}</p>
        </div>
      </section>

      <section class="wf-io-card" :class="{ 'has-error': selectedStep.status === 'error' }">
        <WorkflowDataView
          v-if="selectedStep.output !== undefined"
          title="Результат ноды"
          :description="
            selectedStep.cached
              ? 'Значение восстановлено из успешной ноды предыдущего запуска.'
              : 'Значение, которое нода вернула после выполнения.'
          "
          :value="selectedStep.output"
        />
        <div v-else class="wf-io-empty">
          <ProjectorIcon :name="selectedStep.status === 'error' ? 'circle-alert' : 'arrow-right'" />
          <strong>{{
            selectedStep.status === "done" ? "Нет возвращаемого значения" : "Результата пока нет"
          }}</strong>
          <p>{{ missingOutputHint(selectedStep) }}</p>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.wf-card {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  padding: var(--sp-4);
  border: 1px solid var(--line-strong);
  border-radius: var(--r-lg);
  background: var(--bg-2);
}
.wf-inspector-title-row,
.wf-tab-actions,
.wf-inspector-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.wf-inspector-head {
  justify-content: space-between;
  align-items: flex-start;
  gap: var(--sp-3);
}
.wf-inspector {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--line-strong));
}
.wf-inspector-title {
  min-width: 0;
}
.wf-inspector-title h3 {
  margin: 2px 0 0;
  color: var(--text);
  font-size: var(--fs-md);
}
.wf-eyebrow {
  display: block;
  color: var(--muted);
  font-size: var(--fs-2xs);
  letter-spacing: var(--track-label);
  text-transform: uppercase;
}
.wf-step-id {
  display: inline-block;
  margin-top: var(--sp-1);
  color: var(--muted);
  font: var(--fs-2xs) var(--mono);
}
.wf-step-explanation {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-3);
  padding: var(--sp-3);
  border-radius: var(--r-md);
  background: var(--active);
}
.wf-step-explanation > svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--accent);
}
.wf-step-explanation strong {
  color: var(--text);
  font-size: var(--fs-xs);
}
.wf-step-explanation p,
.wf-notice p,
.wf-io-empty p {
  margin: var(--sp-1) 0 0;
  font-size: var(--fs-xs);
  line-height: var(--lh);
}
.wf-step-state-hint {
  color: var(--muted);
}
.wf-iter-switcher {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-1);
  margin-top: var(--sp-2);
}
.wf-iter-label {
  font-size: var(--fs-2xs);
  color: var(--muted);
  margin-right: var(--sp-1);
}
.wf-step-facts {
  display: flex;
  gap: var(--sp-5);
  flex-wrap: wrap;
  margin: 0;
}
.wf-step-facts > div {
  display: grid;
  gap: 2px;
}
.wf-step-facts dt {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.wf-step-facts dd {
  margin: 0;
  color: var(--text-2);
  font-size: var(--fs-xs);
}
.wf-io-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-3);
  align-items: start;
}
.wf-io-card {
  min-width: 0;
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg);
}
.wf-io-card.has-error {
  border-color: color-mix(in srgb, var(--err) 35%, var(--line));
}
.wf-io-empty {
  display: grid;
  justify-items: start;
  gap: var(--sp-2);
  min-height: 112px;
  align-content: center;
  color: var(--muted);
}
.wf-io-empty > svg {
  width: 18px;
  height: 18px;
}
.wf-io-empty strong {
  color: var(--text-2);
  font-size: var(--fs-sm);
}
.wf-notice {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-2);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  font-size: var(--fs-xs);
}
.wf-notice > svg {
  width: 17px;
  height: 17px;
  flex-shrink: 0;
}
.wf-notice.is-danger {
  border-color: color-mix(in srgb, var(--err) 50%, var(--line));
  background: color-mix(in srgb, var(--err) 7%, var(--bg-2));
  color: var(--err);
}
@media (max-width: 850px) {
  .wf-io-grid {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 560px) {
  .wf-card {
    padding: var(--sp-3);
  }
}
</style>
