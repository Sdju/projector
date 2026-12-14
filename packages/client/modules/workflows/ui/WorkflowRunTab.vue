<script setup lang="ts">
import { computed, ref, toRef, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiStat from "../../../common/ui/UiStat.vue";
import { useCommandScope } from "../../../common/utilities/commands.ts";
import { useTabReadout } from "../../../common/utilities/tab-readout.ts";
import {
  answerWorkflowRun,
  deleteWorkflowRun,
  startWorkflowRun,
  stopWorkflowRun,
} from "../api/client.ts";
import {
  formatWorkflowDuration,
  formatWorkflowTime,
  formatWorkflowTokens,
  isWorkflowRunLive,
  lastResumeStep,
  missingOutputHint,
  runStatusTone,
  stepInputView,
  stepStatusHint,
  stepStatusLabel,
  stepStatusTone,
  workflowKindPresentation,
} from "../model/presentation.ts";
import { refreshWorkflowsBucket, statusLabel, useWorkflowRunLive } from "../model/store.ts";
import WorkflowDataView from "./WorkflowDataView.vue";
import WorkflowGraph from "./WorkflowGraph.vue";
import WorkflowGraphModal from "./WorkflowGraphModal.vue";

const props = defineProps<{
  projectId?: string;
  runId: string;
}>();

const emit = defineEmits<{
  openWorkflow: [workflowId: string, title?: string];
  openRun: [runId: string, title?: string];
  openJob: [jobId: string];
  title: [title: string];
}>();

const { run, error, refresh } = useWorkflowRunLive(toRef(props, "runId"));
const selectedStepId = ref<string | undefined>(undefined);
const answerInput = ref("");
const actionError = ref("");
const busy = ref(false);
const graphExpanded = ref(false);
const commands = useCommandScope(`workflow-run:${props.runId}`, () => ({
  surface: "workflow-run",
  projectId: props.projectId ?? null,
  runId: props.runId,
}));
commands.scope.registerCommand({
  id: "ide.workflow.graph.expand",
  title: "Развернуть схему Workflow",
  description: "Открывает или закрывает схему нод запуска с масштабированием и перемещением.",
  run: () => (graphExpanded.value = !graphExpanded.value),
});

watch(
  run,
  (current) => {
    if (!current) return;
    emit("title", `${current.workflowTitle} #${current.id.slice(0, 6)}`);
    if (!current.steps.some((step) => step.id === selectedStepId.value)) {
      selectedStepId.value = current.pending?.stepId ?? current.steps.at(-1)?.id;
    }
  },
  { immediate: true },
);

watch(
  () => run.value?.pending?.stepId,
  (stepId) => {
    if (!stepId) return;
    selectedStepId.value = stepId;
    answerInput.value = run.value?.pending?.defaultValue ?? "";
  },
);

const selectedStep = computed(() =>
  run.value?.steps.find((step) => step.id === selectedStepId.value),
);
const selectedStepIterations = computed(() => {
  const step = selectedStep.value;
  const steps = run.value?.steps;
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
  selectedStep.value ? (run.value?.steps.indexOf(selectedStep.value) ?? -1) + 1 : 0,
);
const selectedKind = computed(() =>
  selectedStep.value ? workflowKindPresentation[selectedStep.value.kind] : undefined,
);
const selectedStepInput = computed(() =>
  selectedStep.value ? stepInputView(selectedStep.value, run.value?.input) : undefined,
);
type BadgeTone = "neutral" | "success" | "info" | "warning" | "danger";
/** Общие бейджи знают только пять тонов: активный статус показываем как info. */
function badgeTone(tone: string): BadgeTone {
  if (tone === "active") return "info";
  if (tone === "success" || tone === "warning" || tone === "danger") return tone;
  return "neutral";
}
const doneStepCount = computed(
  () => run.value?.steps.filter((step) => step.status === "done").length ?? 0,
);
const progress = computed(() =>
  run.value?.steps.length ? Math.round((doneStepCount.value / run.value.steps.length) * 100) : 0,
);
const totalTokens = computed(
  () => run.value?.steps.reduce((total, step) => total + (step.usage?.totalTokens ?? 0), 0) ?? 0,
);
const durationLabel = computed(() =>
  run.value?.startedAt ? formatWorkflowDuration(run.value.startedAt, run.value.endedAt) : "—",
);
const resumeTarget = computed(() => (run.value ? lastResumeStep(run.value) : undefined));
const runIsLive = computed(() => (run.value ? isWorkflowRunLive(run.value.status) : false));

useTabReadout(() => {
  const current = run.value;
  if (!current) return { text: "Запуск workflow не загружен." };
  const lines = [
    `Workflow: ${current.workflowTitle} (${current.workflowId})`,
    `Запуск: #${current.id} · статус: ${statusLabel(current.status)}`,
    ...current.steps.map(
      (step) =>
        `- [${step.status}] ${step.label} (${step.kind})${step.childRunId ? ` [run #${step.childRunId.slice(0, 6)}]` : ""}${step.cached ? " [cached]" : ""}${step.error ? `: ${step.error}` : ""}`,
    ),
  ];
  if (current.error) lines.push(`Ошибка: ${current.error}`);
  return { text: lines.join("\n") };
});

async function handleStop(): Promise<void> {
  if (!run.value) return;
  actionError.value = "";
  busy.value = true;
  try {
    await stopWorkflowRun(run.value.id);
    await refresh();
    await refreshWorkflowsBucket(props.projectId);
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

async function handleAnswer(value: string): Promise<void> {
  if (!run.value) return;
  actionError.value = "";
  busy.value = true;
  try {
    await answerWorkflowRun(run.value.id, value);
    answerInput.value = "";
    await refresh();
    await refreshWorkflowsBucket(props.projectId);
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

async function handleResume(fromStepId?: string): Promise<void> {
  if (!run.value) return;
  actionError.value = "";
  busy.value = true;
  try {
    const previousId = run.value.id;
    if (fromStepId && isWorkflowRunLive(run.value.status)) {
      await stopWorkflowRun(previousId);
      await refresh();
    }
    const next = await startWorkflowRun({
      workflowId: run.value.workflowId,
      projectId: run.value.projectId ?? props.projectId,
      input: run.value.input,
      ...(fromStepId ? { resumeFromRunId: previousId, fromStepId } : {}),
    });
    await refreshWorkflowsBucket(props.projectId);
    emit("openRun", next.id, next.workflowTitle);
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

commands.scope.registerCommand({
  id: "ide.workflow.run.resumeLast",
  title: "Повторить последний этап Workflow",
  description:
    "Останавливает текущий запуск при необходимости и начинает новый с последней ошибочной или прерванной ноды.",
  run: () => {
    const step = resumeTarget.value;
    if (!step) throw new Error("Нет этапа для повторного запуска.");
    return handleResume(step.id);
  },
});

async function handleDelete(): Promise<void> {
  if (!run.value) return;
  actionError.value = "";
  busy.value = true;
  try {
    await deleteWorkflowRun(run.value.id);
    await refreshWorkflowsBucket(props.projectId);
    await refresh();
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="wf-tab">
    <div v-if="actionError || error" class="wf-notice is-danger" role="alert">
      <ProjectorIcon name="circle-alert" />
      <span>{{ actionError || error }}</span>
    </div>

    <template v-if="run">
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
                <button
                  type="button"
                  class="wf-inline-link"
                  @click="emit('openRun', run.parentRunId)"
                >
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
          <UiButton v-if="runIsLive" size="sm" tone="danger" :busy="busy" @click="handleStop">
            <ProjectorIcon name="square" />Остановить
          </UiButton>
          <UiButton
            v-if="resumeTarget && (run.status === 'running' || run.status === 'queued')"
            size="sm"
            :busy="busy"
            :title="`Остановить запуск и повторить ноду «${resumeTarget.label}»`"
            @click="handleResume(resumeTarget.id)"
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
              @click="handleResume(resumeTarget.id)"
            >
              <ProjectorIcon name="rotate-ccw" />Повторить последний этап
            </UiButton>
            <UiButton
              size="sm"
              :appearance="resumeTarget ? 'outline' : 'solid'"
              :busy="busy"
              @click="handleResume()"
            >
              <ProjectorIcon name="rotate-cw" />Запустить снова
            </UiButton>
            <UiButton size="sm" tone="muted" :busy="busy" @click="handleDelete">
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

      <section v-if="run.pending" class="wf-ask-card">
        <div class="wf-ask-icon"><ProjectorIcon name="message-circle-question" /></div>
        <div class="wf-ask-content">
          <div class="wf-ask-heading">
            <div>
              <span class="wf-eyebrow">Выполнение приостановлено</span>
              <h3>Нужен ваш ответ</h3>
            </div>
            <UiBadge tone="warning" mono>{{ run.pending.stepId }}</UiBadge>
          </div>
          <p class="wf-ask-prompt">{{ run.pending.prompt }}</p>
          <div v-if="run.pending.options?.length" class="wf-ask-row">
            <UiButton
              v-for="opt in run.pending.options"
              :key="opt.id"
              appearance="solid"
              size="sm"
              :busy="busy"
              @click="handleAnswer(opt.id)"
            >
              {{ opt.label }}
            </UiButton>
          </div>
          <div v-else class="wf-ask-row">
            <UiControl
              v-model="answerInput"
              appearance="inset"
              grow
              :placeholder="run.pending.placeholder || 'Введите ответ…'"
              aria-label="Ответ на вопрос workflow"
              @keydown.enter="handleAnswer(answerInput)"
            />
            <UiButton appearance="solid" size="sm" :busy="busy" @click="handleAnswer(answerInput)">
              Ответить и продолжить
            </UiButton>
          </div>
        </div>
      </section>

      <section class="wf-card wf-graph-card">
        <div class="wf-section-head">
          <div>
            <span class="wf-eyebrow">Поток выполнения</span>
            <h3>Схема нод</h3>
          </div>
          <div class="wf-graph-actions">
            <span class="wf-section-hint">Колесо — масштаб, перетаскивание — холст</span>
            <UiButton
              v-if="run.steps.length"
              shape="icon"
              size="sm"
              class="wf-graph-expand"
              aria-label="Развернуть схему"
              title="Развернуть схему для обзора"
              @click="commands.run('ide.workflow.graph.expand')"
            >
              <ProjectorIcon name="maximize-2" aria-hidden="true" />
            </UiButton>
          </div>
        </div>
        <WorkflowGraph
          :steps="run.steps"
          :selected-step-id="selectedStepId"
          @select="selectedStepId = $event"
        />
      </section>
      <WorkflowGraphModal
        v-if="graphExpanded"
        :title="`${run.workflowTitle} · Схема нод`"
        :steps="run.steps"
        :selected-step-id="selectedStepId"
        @select="selectedStepId = $event"
        @close="commands.run('ide.workflow.graph.expand')"
      />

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
                @click="selectedStepId = item.stepId"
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
            <UiButton
              v-if="selectedStep.jobId"
              size="sm"
              @click="emit('openJob', selectedStep.jobId)"
            >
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
              @click="handleResume(selectedStep.id)"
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
              <ProjectorIcon
                :name="selectedStep.status === 'error' ? 'circle-alert' : 'arrow-right'"
              />
              <strong>{{
                selectedStep.status === "done"
                  ? "Нет возвращаемого значения"
                  : "Результата пока нет"
              }}</strong>
              <p>{{ missingOutputHint(selectedStep) }}</p>
            </div>
          </section>
        </div>
      </section>

      <details v-if="run.input !== undefined" class="wf-card wf-run-input">
        <summary>
          <span><ProjectorIcon name="corner-down-right" />Входные данные всего запуска</span>
          <ProjectorIcon name="chevron-down" />
        </summary>
        <WorkflowDataView
          title="Вход запуска"
          description="Фактическое значение input после проверки входной схемой workflow."
          :value="run.input"
        />
      </details>

      <section v-if="run.output !== undefined" class="wf-card wf-final-result">
        <WorkflowDataView
          title="Итоговый результат workflow"
          description="Значение, возвращённое функцией run и проверенное выходной схемой."
          :value="run.output"
        />
      </section>
      <div v-else-if="run.status === 'done'" class="wf-card wf-final-empty">
        <ProjectorIcon name="circle-check" />
        <span>Workflow завершён успешно, но не вернул итогового значения.</span>
      </div>

      <div v-if="run.error" class="wf-notice is-danger" role="alert">
        <ProjectorIcon name="circle-alert" />
        <div>
          <strong>Запуск завершился с ошибкой</strong>
          <p>{{ run.error }}</p>
        </div>
      </div>
    </template>

    <div v-else class="wf-empty">
      <ProjectorIcon name="workflow" />
      <span>Запуск workflow не найден.</span>
    </div>
  </div>
</template>

<style scoped>
.wf-tab {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  padding: var(--sp-4);
  height: 100%;
  overflow: auto;
  color: var(--text-2);
}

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
.wf-tab-actions,
.wf-graph-actions,
.wf-inspector-title-row,
.wf-ask-row,
.wf-section-head,
.wf-inspector-head {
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

.wf-run-title-wrap h2,
.wf-section-head h3,
.wf-inspector-title h3,
.wf-ask-heading h3 {
  margin: 0;
  color: var(--text);
}

.wf-run-title-wrap h2 {
  margin-top: var(--sp-2);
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

.wf-card,
.wf-ask-card {
  border: 1px solid var(--line-strong);
  border-radius: var(--r-lg);
  background: var(--bg-2);
}

.wf-card {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  padding: var(--sp-4);
}

.wf-section-head,
.wf-inspector-head {
  justify-content: space-between;
  align-items: flex-start;
  gap: var(--sp-3);
}

.wf-section-head h3,
.wf-inspector-title h3,
.wf-ask-heading h3 {
  margin-top: 2px;
  font-size: var(--fs-md);
}

.wf-eyebrow {
  display: block;
  color: var(--muted);
  font-size: var(--fs-2xs);
  letter-spacing: var(--track-label);
  text-transform: uppercase;
}

.wf-section-hint {
  color: var(--muted);
  font-size: var(--fs-xs);
}

.wf-ask-card {
  display: flex;
  gap: var(--sp-3);
  padding: var(--sp-4);
  border-color: color-mix(in srgb, var(--warn) 60%, var(--line));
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

.wf-ask-prompt {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-sm);
  line-height: var(--lh);
  white-space: pre-wrap;
}

.wf-ask-row .ui-control {
  flex: 1;
}

.wf-inspector {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--line-strong));
}

.wf-inspector-title {
  min-width: 0;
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

.wf-run-input {
  gap: 0;
}

.wf-run-input > summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  cursor: pointer;
  list-style: none;
  color: var(--text-2);
  font-size: var(--fs-sm);
  font-weight: 600;
}

.wf-run-input > summary::-webkit-details-marker {
  display: none;
}

.wf-run-input > summary > span {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}

.wf-run-input > summary svg {
  width: 16px;
  height: 16px;
  color: var(--muted);
}

.wf-run-input[open] {
  gap: var(--sp-3);
}

.wf-run-input[open] > summary > svg {
  transform: rotate(180deg);
}

.wf-final-result {
  border-color: color-mix(in srgb, var(--run) 50%, var(--line));
  background: color-mix(in srgb, var(--run) 5%, var(--bg-2));
}

.wf-final-empty {
  flex-direction: row;
  align-items: center;
  color: var(--run);
  font-size: var(--fs-sm);
}

.wf-final-empty svg {
  width: 18px;
  height: 18px;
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

.wf-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-2);
  margin: auto;
  color: var(--muted);
  font-size: var(--fs-sm);
}

.wf-empty svg {
  width: 20px;
  height: 20px;
}

@media (max-width: 850px) {
  .wf-run-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .wf-io-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 560px) {
  .wf-tab {
    padding: var(--sp-3);
  }

  .wf-run-header,
  .wf-card,
  .wf-ask-card {
    padding: var(--sp-3);
  }

  .wf-run-stats {
    grid-template-columns: 1fr;
  }

  .wf-ask-card {
    flex-direction: column;
  }
}
</style>
