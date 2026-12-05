<script setup lang="ts">
import { computed, ref, toRef, watch } from "vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiStatusDot from "../../../common/ui/UiStatusDot.vue";
import { useTabReadout } from "../../../common/utilities/tab-readout.ts";
import {
  answerWorkflowRun,
  deleteWorkflowRun,
  startWorkflowRun,
  stopWorkflowRun,
} from "../api/client.ts";
import {
  refreshWorkflowsBucket,
  statusDotTone,
  statusLabel,
  useWorkflowRunLive,
} from "../model/store.ts";
import WorkflowGraph from "./WorkflowGraph.vue";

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

watch(
  run,
  (current) => {
    if (!current) return;
    emit("title", `${current.workflowTitle} #${current.id.slice(0, 6)}`);
    if (!current.steps.some((step) => step.id === selectedStepId.value)) {
      selectedStepId.value = current.steps.at(-1)?.id;
    }
  },
  { immediate: true },
);

const selectedStep = computed(() =>
  run.value?.steps.find((step) => step.id === selectedStepId.value),
);

const durationLabel = computed(() => {
  if (!run.value?.startedAt) return "";
  const end = run.value.endedAt ?? Date.now();
  const ms = Math.max(0, end - run.value.startedAt);
  return ms < 1000 ? `${ms} мс` : `${(ms / 1000).toFixed(1)} с`;
});

useTabReadout(() => {
  const current = run.value;
  if (!current) return { text: "Запуск workflow не загружен." };
  const lines = [
    `Workflow: ${current.workflowTitle} (${current.workflowId})`,
    `Запуск: #${current.id} · статус: ${statusLabel(current.status)}`,
    ...current.steps.map(
      (step) =>
        `- [${step.status}] ${step.label} (${step.kind})${step.cached ? " [cached]" : ""}${step.error ? `: ${step.error}` : ""}`,
    ),
  ];
  if (current.error) lines.push(`Ошибка: ${current.error}`);
  return { text: lines.join("\n") };
});

function formatJson(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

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
    const next = await startWorkflowRun({
      workflowId: run.value.workflowId,
      projectId: run.value.projectId ?? props.projectId,
      input: run.value.input,
      ...(fromStepId ? { resumeFromRunId: run.value.id, fromStepId } : {}),
    });
    await refreshWorkflowsBucket(props.projectId);
    emit("openRun", next.id, next.workflowTitle);
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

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
    <div v-if="actionError || error" class="wf-tab-error">{{ actionError || error }}</div>

    <template v-if="run">
      <header class="wf-tab-header">
        <div class="wf-tab-title-wrap">
          <div class="wf-tab-title">
            <UiStatusDot :tone="statusDotTone(run.status)" :size="8" />
            <h2>{{ run.workflowTitle }}</h2>
            <UiBadge mono>#{{ run.id.slice(0, 6) }}</UiBadge>
            <UiBadge
              :tone="
                run.status === 'error'
                  ? 'danger'
                  : run.status === 'needs-user'
                    ? 'warning'
                    : 'neutral'
              "
            >
              {{ statusLabel(run.status) }}
            </UiBadge>
            <UiBadge v-if="durationLabel" mono>{{ durationLabel }}</UiBadge>
          </div>
          <div class="wf-tab-sub">
            {{ run.workflowId }}
            <template v-if="run.slot"> · слот {{ run.slot }}</template>
            <template v-if="run.resumedFromRunId">
              · повтор из #{{ run.resumedFromRunId.slice(0, 6) }}
              <template v-if="run.resumedFromStepId"> ({{ run.resumedFromStepId }})</template>
            </template>
          </div>
        </div>
        <div class="wf-tab-actions">
          <UiButton size="sm" @click="emit('openWorkflow', run.workflowId, run.workflowTitle)">
            Открыть workflow
          </UiButton>
          <UiButton
            v-if="
              run.status === 'running' || run.status === 'needs-user' || run.status === 'queued'
            "
            size="sm"
            tone="danger"
            :busy="busy"
            @click="handleStop"
          >
            Остановить
          </UiButton>
          <template v-else>
            <UiButton size="sm" appearance="solid" :busy="busy" @click="handleResume()">
              Запустить снова
            </UiButton>
            <UiButton size="sm" tone="muted" :busy="busy" @click="handleDelete"> Удалить </UiButton>
          </template>
        </div>
      </header>

      <div v-if="run.pending" class="wf-ask-card">
        <div class="wf-ask-title">Требуется ответ пользователя</div>
        <div class="wf-ask-prompt">{{ run.pending.prompt }}</div>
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
            @keydown.enter="handleAnswer(answerInput)"
          />
          <UiButton appearance="solid" size="sm" :busy="busy" @click="handleAnswer(answerInput)">
            Ответить
          </UiButton>
        </div>
      </div>

      <WorkflowGraph
        :steps="run.steps"
        :selected-step-id="selectedStepId"
        @select="selectedStepId = $event"
      />

      <section v-if="selectedStep" class="wf-card">
        <div class="wf-card-head">
          <div class="wf-card-head-title">
            <strong>{{ selectedStep.label }}</strong>
            <UiBadge mono>{{ selectedStep.kind }}</UiBadge>
            <UiBadge v-if="selectedStep.cached" tone="info">cached</UiBadge>
            <UiBadge v-if="selectedStep.usage?.model" mono>
              {{ selectedStep.usage.model }}
              <template v-if="selectedStep.usage.totalTokens">
                · {{ selectedStep.usage.totalTokens }} tok
              </template>
            </UiBadge>
          </div>
          <div class="wf-tab-actions">
            <UiButton
              v-if="selectedStep.jobId"
              size="sm"
              @click="emit('openJob', selectedStep.jobId)"
            >
              Открыть задание агента
            </UiButton>
            <UiButton size="sm" :busy="busy" @click="handleResume(selectedStep.id)">
              Повторить с этого шага
            </UiButton>
          </div>
        </div>

        <div v-if="selectedStep.error" class="wf-tab-error">{{ selectedStep.error }}</div>
        <div v-if="selectedStep.input !== undefined" class="wf-block">
          <div class="wf-block-label">Input</div>
          <pre>{{ formatJson(selectedStep.input) }}</pre>
        </div>
        <div v-if="selectedStep.output !== undefined" class="wf-block">
          <div class="wf-block-label">Output</div>
          <pre>{{ formatJson(selectedStep.output) }}</pre>
        </div>
      </section>

      <section v-if="run.output !== undefined" class="wf-card">
        <div class="wf-block-label">Итоговый результат Workflow</div>
        <pre>{{ formatJson(run.output) }}</pre>
      </section>

      <div v-if="run.error" class="wf-tab-error">{{ run.error }}</div>
    </template>

    <div v-else class="wf-empty">Запуск workflow не найден.</div>
  </div>
</template>

<style scoped>
.wf-tab {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  height: 100%;
  overflow: auto;
}

.wf-tab-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.wf-tab-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.wf-tab-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.wf-tab-title h2 {
  margin: 0;
  font-size: 16px;
}

.wf-tab-sub {
  font-size: var(--fs-xs);
  color: var(--muted);
}

.wf-tab-actions,
.wf-ask-row,
.wf-card-head-title {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.wf-card,
.wf-ask-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-md, 8px);
}

.wf-ask-card {
  border-color: var(--warn, #d97706);
  background: rgba(245, 158, 11, 0.08);
}

.wf-ask-title {
  font-size: var(--fs-xs);
  font-weight: 600;
}

.wf-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.wf-block-label {
  font-size: var(--fs-2xs);
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.wf-block pre,
.wf-card pre {
  margin: 4px 0 0;
  padding: 8px 10px;
  border-radius: var(--r-sm);
  background: var(--bg-2, rgba(0, 0, 0, 0.2));
  overflow: auto;
  max-height: 280px;
  font: var(--fs-xs) var(--mono);
}

.wf-tab-error {
  color: var(--danger, #f87171);
  font-size: var(--fs-xs);
}

.wf-empty {
  margin: auto;
  color: var(--muted);
  font-size: var(--fs-sm);
}
</style>
