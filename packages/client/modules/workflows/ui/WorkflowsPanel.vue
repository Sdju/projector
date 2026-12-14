<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type {
  WorkflowCatalog,
  WorkflowRun,
  WorkflowRunSummary,
  WorkflowSlotId,
} from "@ai-projector/core/modules/workflows/index.ts";
import {
  answerWorkflowRun,
  deleteWorkflowRun,
  fetchWorkflowCatalog,
  fetchWorkflowRun,
  fetchWorkflowRuns,
  forkWorkflowScript,
  setProjectWorkflowsTrust,
  setWorkflowSlot,
  startWorkflowRun,
  stopWorkflowRun,
} from "../api/client.ts";
import { registerWorkflowCommands } from "../model/commands.ts";
import { isWorkflowRunLive, lastResumeStep } from "../model/presentation.ts";
import WorkflowGraph from "./WorkflowGraph.vue";

const props = defineProps<{
  projectId?: string;
}>();

const emit = defineEmits<{
  openFile: [path: string];
  openJob: [jobId: string];
  openWorkflow: [workflowId: string, title: string];
}>();

const catalog = ref<WorkflowCatalog | null>(null);
const runs = ref<WorkflowRunSummary[]>([]);
const selectedRun = ref<WorkflowRun | null>(null);
const selectedStepId = ref<string | undefined>(undefined);
const answerInput = ref("");
const busy = ref(false);
const errorMessage = ref("");

const onWorkflowsChanged = () => {
  void refresh();
};

const selectedStep = computed(() =>
  selectedRun.value?.steps.find((step) => step.id === selectedStepId.value),
);
const resumeTarget = computed(() =>
  selectedRun.value ? lastResumeStep(selectedRun.value) : undefined,
);

async function refresh(): Promise<void> {
  try {
    const [nextCatalog, nextRuns] = await Promise.all([
      fetchWorkflowCatalog(props.projectId),
      fetchWorkflowRuns({ projectId: props.projectId }),
    ]);
    catalog.value = nextCatalog;
    runs.value = nextRuns;
    if (selectedRun.value) {
      selectedRun.value = await fetchWorkflowRun(selectedRun.value.id).catch(() => null);
    } else if (nextRuns[0]) {
      await selectRun(nextRuns[0].id);
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  }
}

async function selectRun(runId: string): Promise<void> {
  try {
    const run = await fetchWorkflowRun(runId);
    selectedRun.value = run;
    if (!run.steps.some((step) => step.id === selectedStepId.value)) {
      selectedStepId.value = run.steps.at(-1)?.id;
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  }
}

async function resumeWorkflow(fromStepId: string): Promise<void> {
  const previous = selectedRun.value;
  if (!previous) return;
  errorMessage.value = "";
  busy.value = true;
  try {
    if (isWorkflowRunLive(previous.status)) {
      await stopWorkflowRun(previous.id);
    }
    const run = await startWorkflowRun({
      workflowId: previous.workflowId,
      projectId: props.projectId,
      input: previous.input,
      resumeFromRunId: previous.id,
      fromStepId,
    });
    await refresh();
    await selectRun(run.id);
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  } finally {
    busy.value = false;
  }
}

async function handleFork(sourceId: string, target: "user" | "project"): Promise<void> {
  errorMessage.value = "";
  busy.value = true;
  try {
    const created = await forkWorkflowScript({
      sourceId,
      target,
      projectId: props.projectId,
    });
    await refresh();
    if (target === "project" && created.filePath) {
      const idx = created.filePath.indexOf(".projector/");
      if (idx >= 0) emit("openFile", created.filePath.slice(idx));
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  } finally {
    busy.value = false;
  }
}

async function handleSlotChange(slot: WorkflowSlotId, event: Event): Promise<void> {
  const value = (event.target as HTMLSelectElement).value;
  errorMessage.value = "";
  try {
    await setWorkflowSlot(slot, value || null);
    await refresh();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  }
}

async function handleTrust(trusted: boolean): Promise<void> {
  if (!props.projectId) return;
  errorMessage.value = "";
  try {
    await setProjectWorkflowsTrust(props.projectId, trusted);
    await refresh();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  }
}

async function handleStop(runId: string): Promise<void> {
  errorMessage.value = "";
  try {
    selectedRun.value = await stopWorkflowRun(runId);
    await refresh();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  }
}

async function handleAnswer(runId: string, value: string): Promise<void> {
  errorMessage.value = "";
  try {
    selectedRun.value = await answerWorkflowRun(runId, value);
    answerInput.value = "";
    await refresh();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  }
}

async function handleDeleteRun(runId: string): Promise<void> {
  errorMessage.value = "";
  try {
    await deleteWorkflowRun(runId);
    if (selectedRun.value?.id === runId) {
      selectedRun.value = null;
      selectedStepId.value = undefined;
    }
    await refresh();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  }
}

function bindingFor(slot: WorkflowSlotId): string {
  const entry = catalog.value?.bindings.find((item) => item.slot === slot);
  return entry?.override ? entry.workflowId : "";
}

function formatJson(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

registerWorkflowCommands({
  projectId: () => props.projectId,
  refresh,
  selectRun,
});

watch(
  () => props.projectId,
  () => {
    void refresh();
  },
);

onMounted(() => {
  void refresh();
  window.addEventListener("projector:workflows-changed", onWorkflowsChanged);
  window.addEventListener("projector:events-open", onWorkflowsChanged);
});

onBeforeUnmount(() => {
  window.removeEventListener("projector:workflows-changed", onWorkflowsChanged);
  window.removeEventListener("projector:events-open", onWorkflowsChanged);
});
</script>

<template>
  <div class="wf-panel">
    <div v-if="errorMessage" class="wf-error">{{ errorMessage }}</div>

    <div class="wf-layout">
      <aside class="wf-sidebar">
        <section class="wf-section">
          <div class="wf-section-head">
            <h3>Workflows</h3>
            <button type="button" class="wf-btn" @click="refresh">Обновить</button>
          </div>

          <div
            v-if="catalog?.projectTrust?.present && !catalog.projectTrust.trusted"
            class="wf-trust-banner"
          >
            <div>
              {{
                catalog.projectTrust.revoked
                  ? "Файлы в .projector/workflows изменились и требуют повторного доверия."
                  : "В проекте найдены скрипты .projector/workflows. Подтвердите доверие для запуска."
              }}
            </div>
            <button type="button" class="wf-btn wf-btn-primary" @click="handleTrust(true)">
              Доверять
            </button>
          </div>

          <div class="wf-list">
            <div v-for="wf in catalog?.workflows ?? []" :key="wf.id" class="wf-card">
              <div class="wf-card-title">
                <span>{{ wf.title }}</span>
                <span class="wf-badge">{{ wf.source }}</span>
              </div>
              <div class="wf-card-id">{{ wf.id }}</div>
              <div v-if="wf.description" class="wf-card-desc">{{ wf.description }}</div>
              <div v-if="wf.error" class="wf-card-err">{{ wf.error }}</div>
              <div class="wf-card-actions">
                <button
                  type="button"
                  class="wf-btn wf-btn-primary"
                  @click="emit('openWorkflow', wf.id, wf.title)"
                >
                  Параметры запуска
                </button>
                <button
                  v-if="wf.forkable && projectId"
                  type="button"
                  class="wf-btn"
                  :disabled="busy"
                  @click="handleFork(wf.id, 'project')"
                >
                  Форк в проект
                </button>
                <button
                  v-if="wf.forkable"
                  type="button"
                  class="wf-btn"
                  :disabled="busy"
                  @click="handleFork(wf.id, 'user')"
                >
                  Форк глобально
                </button>
              </div>
            </div>
          </div>
        </section>

        <section class="wf-section">
          <h3>Слоты IDE</h3>
          <div v-for="slot in catalog?.slots ?? []" :key="slot.id" class="wf-slot-row">
            <div class="wf-slot-label">
              <strong>{{ slot.title }}</strong>
              <span class="wf-slot-id">{{ slot.id }}</span>
            </div>
            <select
              class="wf-select"
              :value="bindingFor(slot.id)"
              @change="handleSlotChange(slot.id, $event)"
            >
              <option value="">
                По умолчанию{{ slot.builtinWorkflowId ? ` (${slot.builtinWorkflowId})` : " (нет)" }}
              </option>
              <option
                v-for="wf in (catalog?.workflows ?? []).filter((w) => w.trusted && !w.error)"
                :key="wf.id"
                :value="wf.id"
              >
                {{ wf.title }} ({{ wf.id }})
              </option>
            </select>
          </div>
        </section>

        <section class="wf-section">
          <h3>Запуски ({{ runs.length }})</h3>
          <div class="wf-runs">
            <button
              v-for="run in runs"
              :key="run.id"
              type="button"
              class="wf-run-item"
              :class="{ 'is-active': selectedRun?.id === run.id }"
              @click="selectRun(run.id)"
            >
              <span class="wf-run-title">{{ run.workflowTitle }}</span>
              <span class="wf-status" :class="`is-${run.status}`">{{ run.status }}</span>
            </button>
          </div>
        </section>
      </aside>

      <main class="wf-main">
        <template v-if="selectedRun">
          <header class="wf-run-head">
            <div>
              <h2>{{ selectedRun.workflowTitle }}</h2>
              <div class="wf-run-sub">
                {{ selectedRun.workflowId }} · #{{ selectedRun.id }} ·
                <span class="wf-status" :class="`is-${selectedRun.status}`">
                  {{ selectedRun.status }}
                </span>
              </div>
            </div>
            <div class="wf-run-actions">
              <button
                v-if="isWorkflowRunLive(selectedRun.status)"
                type="button"
                class="wf-btn"
                @click="handleStop(selectedRun.id)"
              >
                Остановить
              </button>
              <button
                v-if="resumeTarget && selectedRun.status === 'running'"
                type="button"
                class="wf-btn"
                :disabled="busy"
                @click="resumeWorkflow(resumeTarget.id)"
              >
                Остановить и повторить этап
              </button>
              <button
                v-if="resumeTarget && !isWorkflowRunLive(selectedRun.status)"
                type="button"
                class="wf-btn"
                :disabled="busy"
                @click="resumeWorkflow(resumeTarget.id)"
              >
                Повторить последний этап
              </button>
              <button
                v-if="!isWorkflowRunLive(selectedRun.status)"
                type="button"
                class="wf-btn"
                @click="handleDeleteRun(selectedRun.id)"
              >
                Удалить
              </button>
            </div>
          </header>

          <div v-if="selectedRun.pending" class="wf-ask-box">
            <div class="wf-ask-prompt">{{ selectedRun.pending.prompt }}</div>
            <div v-if="selectedRun.pending.options?.length" class="wf-ask-options">
              <button
                v-for="opt in selectedRun.pending.options"
                :key="opt.id"
                type="button"
                class="wf-btn wf-btn-primary"
                @click="handleAnswer(selectedRun.id, opt.id)"
              >
                {{ opt.label }}
              </button>
            </div>
            <div v-else class="wf-ask-form">
              <input
                v-model="answerInput"
                class="wf-input"
                :placeholder="selectedRun.pending.placeholder || 'Введите ответ...'"
              />
              <button
                type="button"
                class="wf-btn wf-btn-primary"
                @click="handleAnswer(selectedRun.id, answerInput)"
              >
                Ответить
              </button>
            </div>
          </div>

          <WorkflowGraph
            :steps="selectedRun.steps"
            :selected-step-id="selectedStepId"
            @select="selectedStepId = $event"
          />

          <div v-if="selectedStep" class="wf-inspector">
            <div class="wf-inspector-head">
              <strong>Шаг: {{ selectedStep.label }}</strong>
              <div class="wf-inspector-actions">
                <button
                  v-if="selectedStep.childRunId"
                  type="button"
                  class="wf-btn"
                  @click="selectRun(selectedStep.childRunId)"
                >
                  Открыть дочерний запуск
                </button>
                <button
                  v-if="selectedStep.jobId"
                  type="button"
                  class="wf-btn"
                  @click="emit('openJob', selectedStep.jobId)"
                >
                  Открыть задание агента
                </button>
                <button
                  type="button"
                  class="wf-btn"
                  :disabled="busy"
                  @click="resumeWorkflow(selectedStep.id)"
                >
                  Повторить с этого шага
                </button>
              </div>
            </div>
            <div v-if="selectedStep.error" class="wf-card-err">{{ selectedStep.error }}</div>
            <div v-if="selectedStep.input !== undefined" class="wf-code-block">
              <div class="wf-label">Input</div>
              <pre>{{ formatJson(selectedStep.input) }}</pre>
            </div>
            <div v-if="selectedStep.output !== undefined" class="wf-code-block">
              <div class="wf-label">Output</div>
              <pre>{{ formatJson(selectedStep.output) }}</pre>
            </div>
          </div>

          <div v-if="selectedRun.output !== undefined" class="wf-code-block">
            <div class="wf-label">Итоговый результат Workflow</div>
            <pre>{{ formatJson(selectedRun.output) }}</pre>
          </div>
          <div v-if="selectedRun.error" class="wf-error">{{ selectedRun.error }}</div>
        </template>

        <div v-else class="wf-empty">Выберите или запустите workflow слева</div>
      </main>
    </div>
  </div>
</template>

<style scoped>
.wf-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 12px;
  gap: 10px;
  overflow: hidden;
}

.wf-layout {
  display: grid;
  grid-template-columns: 320px 1fr;
  gap: 14px;
  min-height: 0;
  flex: 1;
}

.wf-sidebar,
.wf-main {
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow: auto;
  min-height: 0;
}

.wf-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.wf-section-head,
.wf-run-head,
.wf-inspector-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.wf-card {
  border: 1px solid var(--border, rgba(128, 128, 128, 0.25));
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.wf-card-title {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-weight: 600;
  font-size: 13px;
}

.wf-card-id,
.wf-slot-id,
.wf-run-sub {
  font-size: 11px;
  opacity: 0.7;
}

.wf-card-desc {
  font-size: 12px;
  opacity: 0.85;
}

.wf-card-actions,
.wf-run-actions,
.wf-inspector-actions,
.wf-ask-options,
.wf-ask-form {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.wf-badge {
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 999px;
  background: rgba(128, 128, 128, 0.18);
}

.wf-btn {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--border, rgba(128, 128, 128, 0.35));
  background: transparent;
  color: inherit;
  font-size: 12px;
  cursor: pointer;
}

.wf-btn-primary {
  background: var(--accent, #3b82f6);
  border-color: transparent;
  color: #fff;
}

.wf-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.wf-select,
.wf-input {
  width: 100%;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid var(--border, rgba(128, 128, 128, 0.35));
  background: var(--surface-1, transparent);
  color: inherit;
  font-size: 12px;
  font-family: inherit;
}

.wf-runs {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.wf-run-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: rgba(128, 128, 128, 0.08);
  color: inherit;
  cursor: pointer;
  font-size: 12px;
}

.wf-run-item.is-active {
  border-color: var(--accent, #3b82f6);
}

.wf-status.is-done {
  color: #34d399;
}

.wf-status.is-running {
  color: #60a5fa;
}

.wf-status.is-needs-user {
  color: #fbbf24;
}

.wf-status.is-error {
  color: #f87171;
}

.wf-inspector,
.wf-ask-box,
.wf-trust-banner {
  border: 1px solid var(--border, rgba(128, 128, 128, 0.3));
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.wf-code-block pre {
  margin: 4px 0 0;
  padding: 8px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.22);
  overflow: auto;
  max-height: 220px;
  font-size: 12px;
}

.wf-label {
  font-size: 11px;
  opacity: 0.7;
}

.wf-error,
.wf-card-err {
  color: #f87171;
  font-size: 12px;
}

.wf-empty {
  margin: auto;
  opacity: 0.65;
  font-size: 13px;
}
</style>
