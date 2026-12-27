<script setup lang="ts">
import { CanvasLink } from "../../ui/CanvasLink/index.ts";
import { computed, ref, toRef, watch } from "vue";
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiButton } from "../../ui/UiButton/index.ts";
import { useCommandScope } from "../../ui/commands/index.ts";
import { useTabReadout } from "../../ui/runtime/index.ts";
import {
  answerWorkflowRun,
  deleteWorkflowRun,
  startWorkflowRun,
  stopWorkflowRun,
} from "../api/client.ts";
import { isWorkflowRunLive, lastResumeStep } from "../model/presentation.ts";
import { refreshWorkflowsBucket, statusLabel, useWorkflowRunLive } from "../model/store.ts";
import WorkflowDataView from "./WorkflowDataView.vue";
import WorkflowGraph from "./WorkflowGraph.vue";
import WorkflowGraphModal from "./WorkflowGraphModal.vue";
import WorkflowRunHeader from "./WorkflowRunHeader.vue";
import WorkflowRunAskCard from "./WorkflowRunAskCard.vue";
import WorkflowRunInspector from "./WorkflowRunInspector.vue";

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
  if (current.saveError) lines.push(`Сохранение: ${current.saveError}`);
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
      ...(run.value.parts?.length ? { parts: run.value.parts } : {}),
      ...(fromStepId || run.value.canvas?.exclusive
        ? { resumeFromRunId: previousId, fromStepId }
        : {}),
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
      <WorkflowRunHeader
        :run="run"
        :busy="busy"
        :resume-target="resumeTarget"
        :run-is-live="runIsLive"
        @open-workflow="(id, title) => emit('openWorkflow', id, title)"
        @open-run="(id, title) => emit('openRun', id, title)"
        @stop="handleStop"
        @resume="handleResume"
        @delete="handleDelete"
      />

      <CanvasLink
        v-if="run.canvas?.exclusive && (run.pending || run.taskWorktree)"
        :binding="run.canvas"
        :project-id="run.projectId"
      />
      <WorkflowRunAskCard
        v-else-if="run.pending"
        v-model:answer-input="answerInput"
        :pending="run.pending"
        :busy="busy"
        @answer="handleAnswer"
      />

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

      <WorkflowRunInspector
        :run="run"
        :step-id="selectedStepId"
        :busy="busy"
        :run-is-live="runIsLive"
        @select-step="selectedStepId = $event"
        @open-run="(id, title) => emit('openRun', id, title)"
        @open-job="emit('openJob', $event)"
        @resume="handleResume"
      />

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

      <div
        v-if="run.saveError && run.saveError !== run.error"
        class="wf-notice is-warning"
        role="alert"
      >
        <ProjectorIcon name="circle-alert" />
        <div>
          <strong>История запуска не сохраняется</strong>
          <p>{{ run.saveError }}</p>
        </div>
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

.wf-card {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  padding: var(--sp-4);
  border: 1px solid var(--line-strong);
  border-radius: var(--r-lg);
  background: var(--bg-2);
}

.wf-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
}

.wf-section-head h3 {
  margin: 2px 0 0;
  color: var(--text);
  font-size: var(--fs-md);
}

.wf-graph-actions {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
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

.wf-notice.is-warning {
  border-color: color-mix(in srgb, var(--warn) 50%, var(--line));
  background: color-mix(in srgb, var(--warn) 7%, var(--bg-2));
  color: var(--warn);
}

.wf-notice p {
  margin: var(--sp-1) 0 0;
  font-size: var(--fs-xs);
  line-height: var(--lh);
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

@media (max-width: 560px) {
  .wf-tab {
    padding: var(--sp-3);
  }
  .wf-card {
    padding: var(--sp-3);
  }
}
</style>
