<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiStat from "../../../common/ui/UiStat.vue";
import UiStatusDot from "../../../common/ui/UiStatusDot.vue";
import { useCommandScope } from "../../../common/utilities/commands.ts";
import { useTabReadout } from "../../../common/utilities/tab-readout.ts";
import { Field } from "../../agent-widgets/field/index.ts";
import { forkWorkflowScript, startWorkflowRun } from "../api/client.ts";
import {
  formatWorkflowDuration,
  formatWorkflowTime,
  runStatusTone,
  sourceLabel,
} from "../model/presentation.ts";
import {
  relativeProjectPath,
  statusDotTone,
  statusLabel,
  useWorkflowsStore,
} from "../model/store.ts";

const props = defineProps<{
  projectId?: string;
  workflowId: string;
}>();

const emit = defineEmits<{
  openRun: [runId: string, title?: string];
  openFile: [path: string];
  openSlots: [];
  title: [title: string];
}>();

const { catalog, runs, refresh } = useWorkflowsStore(() => props.projectId);
const inputJson = ref("{}");
const formValues = ref<Record<string, unknown>>({});
const busy = ref(false);
const actionError = ref("");
const runError = ref("");

const workflow = computed(() =>
  catalog.value?.workflows.find((item) => item.id === props.workflowId),
);
const launchForm = computed(() => workflow.value?.launchForm);
const canRun = computed(() => Boolean(workflow.value?.trusted && !workflow.value.error));

watch(
  [
    () => props.projectId,
    () => props.workflowId,
    () => workflow.value?.hash,
    () => !!launchForm.value,
  ],
  () => {
    formValues.value = Object.fromEntries(
      (launchForm.value?.fields ?? []).map((field) => [field.name, field.initial]),
    );
    inputJson.value = "{}";
    runError.value = "";
  },
  { immediate: true },
);

const workflowRuns = computed(() =>
  runs.value.filter((item) => item.workflowId === props.workflowId),
);

const activeRunCount = computed(
  () =>
    workflowRuns.value.filter((run) => ["queued", "running", "needs-user"].includes(run.status))
      .length,
);

const boundSlots = computed(() =>
  (catalog.value?.bindings ?? [])
    .filter((binding) => binding.workflowId === props.workflowId)
    .map((binding) => binding.slot),
);

const inputError = computed(() => {
  if (!inputJson.value.trim()) return "";
  try {
    JSON.parse(inputJson.value);
    return "";
  } catch {
    return "Введите корректный JSON: проверьте кавычки, скобки и запятые.";
  }
});

watch(
  workflow,
  (item) => {
    if (item?.title) emit("title", item.title);
  },
  { immediate: true },
);

useTabReadout(() => {
  const item = workflow.value;
  if (!item) return { text: `Workflow ${props.workflowId} не найден.` };
  return {
    text: [
      `Workflow: ${item.title} (${item.id})`,
      `Источник: ${item.source}${item.slot ? ` · слот: ${item.slot}` : ""}`,
      item.description ?? "",
      `Запусков: ${workflowRuns.value.length}`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
});

function formatInput(): void {
  if (inputError.value) return;
  const raw = inputJson.value.trim();
  inputJson.value = raw ? JSON.stringify(JSON.parse(raw), null, 2) : "{}";
}

async function handleRun(): Promise<void> {
  if (!canRun.value || busy.value || (!launchForm.value && inputError.value)) return;
  runError.value = "";
  busy.value = true;
  try {
    const raw = inputJson.value.trim();
    const run = await startWorkflowRun({
      workflowId: props.workflowId,
      projectId: props.projectId,
      input: launchForm.value ? formValues.value : raw ? JSON.parse(raw) : undefined,
    });
    await refresh();
    emit("openRun", run.id, run.workflowTitle);
  } catch (cause) {
    runError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

const launchControls = ref<HTMLFormElement>();
const commands = useCommandScope(`workflow-detail:${props.workflowId}:${useId()}`, () => ({
  surface: "workflow-detail",
  projectId: props.projectId ?? null,
  workflowId: props.workflowId,
}));
commands.scope.registerCommand({
  id: "ide.workflow.launch.submit",
  title: "Запустить workflow с выбранными параметрами",
  description: "Проверяет и отправляет параметры из открытой карточки workflow.",
  palette: false,
  enabled: () => canRun.value && !busy.value && Boolean(launchForm.value || !inputError.value),
  run: () => {
    if (launchControls.value?.reportValidity()) return handleRun();
  },
});

async function handleFork(target: "project" | "user"): Promise<void> {
  actionError.value = "";
  busy.value = true;
  try {
    const created = await forkWorkflowScript({
      sourceId: props.workflowId,
      target,
      projectId: props.projectId,
    });
    await refresh();
    const rel = relativeProjectPath(created.filePath);
    if (rel) emit("openFile", rel);
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="wf-detail">
    <div v-if="actionError" class="wf-notice is-danger" role="alert">
      <ProjectorIcon name="circle-alert" />{{ actionError }}
    </div>

    <template v-if="workflow">
      <header class="wf-head">
        <div class="wf-head-main">
          <div class="wf-workflow-icon"><ProjectorIcon name="workflow" /></div>
          <div class="wf-head-copy">
            <div class="wf-head-row">
              <UiBadge tone="info">{{ sourceLabel(workflow.source) }}</UiBadge>
              <UiBadge v-if="workflow.trusted" tone="neutral">Доверенный</UiBadge>
              <UiBadge v-else tone="warning">Требует доверия</UiBadge>
              <UiBadge v-for="slot in boundSlots" :key="slot" tone="info" mono>{{ slot }}</UiBadge>
            </div>
            <h2>{{ workflow.title }}</h2>
            <code class="wf-sub">{{ workflow.id }}</code>
          </div>
        </div>

        <div class="wf-actions">
          <UiButton
            v-if="relativeProjectPath(workflow.filePath)"
            size="sm"
            @click="emit('openFile', relativeProjectPath(workflow.filePath)!)"
          >
            <ProjectorIcon name="file-code" />Открыть код
          </UiButton>
          <UiButton
            v-if="workflow.forkable && projectId"
            size="sm"
            :busy="busy"
            @click="handleFork('project')"
          >
            <ProjectorIcon name="git-fork" />Форк в проект
          </UiButton>
          <UiButton v-if="workflow.forkable" size="sm" :busy="busy" @click="handleFork('user')">
            Форк глобально
          </UiButton>
          <UiButton size="sm" appearance="quiet" @click="emit('openSlots')">
            <ProjectorIcon name="puzzle" />Слоты IDE
          </UiButton>
        </div>
      </header>

      <p v-if="workflow.description" class="wf-desc">{{ workflow.description }}</p>

      <div v-if="workflow.error" class="wf-notice is-danger" role="alert">
        <ProjectorIcon name="circle-alert" />
        <div>
          <strong>Workflow не может быть запущен</strong>
          <p>{{ workflow.error }}</p>
        </div>
      </div>
      <div v-else-if="!workflow.trusted" class="wf-notice is-warning">
        <ProjectorIcon name="shield-question" />
        <div>
          <strong>Запуск заблокирован настройками доверия</strong>
          <p>Проверьте код скрипта и разрешите workflows проекта в обзорной вкладке.</p>
        </div>
      </div>

      <section class="wf-card wf-launch-card">
        <div class="wf-card-heading">
          <div class="wf-card-icon"><ProjectorIcon name="play" /></div>
          <div>
            <h3>Параметры запуска</h3>
          </div>
        </div>
        <form
          ref="launchControls"
          class="wf-launch-form"
          @submit.prevent="commands.run('ide.workflow.launch.submit')"
        >
          <fieldset v-if="launchForm" class="wf-launch-fields" :disabled="!canRun || busy">
            <Field
              v-for="field in launchForm.fields"
              :key="field.name"
              v-bind="field"
              v-model="formValues[field.name]"
            />
          </fieldset>
          <label v-else class="wf-field">
            <span class="wf-label">Входные данные · JSON</span>
            <span class="wf-field-hint">
              Набор полей определяется input-схемой в коде workflow. Пустое поле означает undefined.
            </span>
            <UiControl
              v-model="inputJson"
              as="textarea"
              appearance="inset"
              mono
              rows="6"
              aria-label="Входные данные workflow"
              :aria-invalid="Boolean(inputError)"
            />
          </label>
          <p v-if="inputError" class="wf-input-error" role="alert">{{ inputError }}</p>
          <div class="wf-launch-footer">
            <span class="wf-launch-note">
              <ProjectorIcon name="info" />Результат появится в отдельной вкладке запуска
            </span>
            <div class="wf-actions">
              <UiButton
                v-if="!launchForm"
                size="sm"
                :disabled="!inputJson.trim() || Boolean(inputError)"
                @click="formatInput"
              >
                Форматировать
              </UiButton>
              <UiButton
                appearance="solid"
                size="sm"
                type="submit"
                :disabled="!canRun || (!launchForm && Boolean(inputError))"
                :busy="busy"
              >
                <ProjectorIcon name="play" />{{ launchForm?.submitLabel ?? "Запустить workflow" }}
              </UiButton>
            </div>
          </div>
          <p v-if="runError" class="wf-input-error" role="alert">{{ runError }}</p>
        </form>
      </section>

      <section class="wf-overview" aria-label="Сведения о workflow">
        <UiStat label="Всего запусков" :value="workflowRuns.length" />
        <UiStat label="Активные" :value="activeRunCount" />
        <UiStat label="Источник" :value="sourceLabel(workflow.source)" />
        <UiStat label="Слоты IDE" :value="boundSlots.length" />
      </section>

      <section class="wf-card wf-history-card">
        <div class="wf-section-head">
          <div>
            <h3>История запусков</h3>
            <p>Последние выполнения со статусами и длительностью</p>
          </div>
          <UiBadge>{{ workflowRuns.length }}</UiBadge>
        </div>
        <div v-if="workflowRuns.length" class="wf-run-list">
          <button
            v-for="run in workflowRuns"
            :key="run.id"
            type="button"
            class="wf-run-row"
            @click="emit('openRun', run.id, run.workflowTitle)"
          >
            <span class="wf-run-status-icon" :class="`is-${runStatusTone(run.status)}`">
              <UiStatusDot :tone="statusDotTone(run.status)" />
            </span>
            <span class="wf-run-main">
              <span class="wf-run-title-line">
                <strong>#{{ run.id.slice(0, 6) }}</strong>
                <span :class="`is-${runStatusTone(run.status)}`">{{
                  statusLabel(run.status)
                }}</span>
              </span>
              <span class="wf-run-meta">{{ formatWorkflowTime(run.createdAt) }}</span>
            </span>
            <span class="wf-run-facts">
              <span><ProjectorIcon name="list-checks" />{{ run.stepCount }} нод</span>
              <span
                ><ProjectorIcon name="timer" />{{
                  formatWorkflowDuration(run.startedAt, run.endedAt)
                }}</span
              >
            </span>
            <ProjectorIcon name="chevron-right" class="wf-run-arrow" />
          </button>
        </div>
        <div v-else class="wf-empty-history">
          <ProjectorIcon name="history" />
          <div>
            <strong>Запусков пока не было</strong>
            <p>Настройте вход выше и запустите первый workflow.</p>
          </div>
        </div>
      </section>
    </template>

    <div v-else class="wf-empty">
      <ProjectorIcon name="workflow" />
      <span>Workflow «{{ workflowId }}» не найден.</span>
    </div>
  </div>
</template>

<style scoped>
.wf-detail {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  padding: var(--sp-4);
  height: 100%;
  overflow: auto;
  color: var(--text-2);
}

.wf-head,
.wf-head-main,
.wf-head-row,
.wf-actions,
.wf-card-heading,
.wf-section-head,
.wf-launch-footer,
.wf-launch-note {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}

.wf-head,
.wf-section-head,
.wf-launch-footer {
  justify-content: space-between;
}

.wf-head {
  align-items: flex-start;
  gap: var(--sp-4);
  padding: var(--sp-4);
  border: 1px solid var(--line-strong);
  border-radius: var(--r-lg);
  background: linear-gradient(120deg, var(--bg-2), var(--bg));
}

.wf-head-main {
  align-items: flex-start;
  gap: var(--sp-3);
  min-width: 0;
}

.wf-workflow-icon,
.wf-card-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  border: 1px solid var(--line-strong);
  background: var(--active);
  color: var(--accent);
}

.wf-workflow-icon {
  width: 42px;
  height: 42px;
  border-radius: var(--r-lg);
}

.wf-workflow-icon svg {
  width: 21px;
  height: 21px;
}

.wf-head h2 {
  margin: var(--sp-2) 0 0;
  color: var(--text);
  font-size: var(--fs-lg);
  line-height: 1.25;
}

.wf-sub {
  display: inline-block;
  margin-top: var(--sp-1);
  color: var(--muted);
  font: var(--fs-xs) var(--mono);
  overflow-wrap: anywhere;
}

.wf-desc {
  margin: 0;
  padding: 0 var(--sp-1);
  color: var(--text-2);
  font-size: var(--fs-sm);
  line-height: var(--lh);
}

.wf-overview {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--sp-2);
}

.wf-overview > * {
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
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

.wf-card-heading {
  align-items: flex-start;
  gap: var(--sp-3);
}

.wf-card-icon {
  width: 32px;
  height: 32px;
  border-radius: var(--r-md);
}

.wf-card-icon svg {
  width: 15px;
  height: 15px;
}

.wf-card h3 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-md);
}

.wf-card-heading p,
.wf-section-head p,
.wf-empty-history p,
.wf-notice p {
  margin: 2px 0 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: var(--lh);
}

.wf-field {
  display: grid;
  gap: var(--sp-2);
}

.wf-launch-form,
.wf-launch-fields {
  display: grid;
  gap: var(--sp-3);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.wf-label {
  color: var(--text-2);
  font-size: var(--fs-xs);
  font-weight: 600;
}

.wf-field-hint {
  color: var(--muted);
  font-size: var(--fs-2xs);
  line-height: var(--lh);
}

.wf-field :deep(textarea) {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  line-height: var(--lh);
}

.wf-input-error {
  margin: 0;
  color: var(--err);
  font-size: var(--fs-xs);
}

.wf-launch-note {
  color: var(--muted);
  font-size: var(--fs-2xs);
}

.wf-launch-note svg {
  width: 14px;
  height: 14px;
}

.wf-run-list {
  display: grid;
  gap: var(--sp-2);
}

.wf-run-row {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  width: 100%;
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg);
  color: var(--text-2);
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--t-fast),
    background var(--t-fast);
}

.wf-run-row:hover,
.wf-run-row:focus-visible {
  border-color: var(--line-strong);
  background: var(--bg-3);
}

.wf-run-status-icon {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  border-radius: var(--r-full);
  background: var(--active);
}

.wf-run-main {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.wf-run-title-line {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}

.wf-run-title-line strong {
  color: var(--text);
  font: var(--fs-xs) var(--mono);
}

.wf-run-title-line > span,
.wf-run-meta {
  color: var(--muted);
  font-size: var(--fs-2xs);
}

.wf-run-title-line > span.is-success {
  color: var(--run);
}

.wf-run-title-line > span.is-active {
  color: var(--info);
}

.wf-run-title-line > span.is-warning {
  color: var(--warn);
}

.wf-run-title-line > span.is-danger {
  color: var(--err);
}

.wf-run-facts {
  display: flex;
  align-items: center;
  gap: var(--sp-4);
  margin-left: auto;
  color: var(--muted);
  font-size: var(--fs-2xs);
}

.wf-run-facts > span {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
}

.wf-run-facts svg,
.wf-run-arrow {
  width: 14px;
  height: 14px;
}

.wf-run-arrow {
  flex-shrink: 0;
  color: var(--muted);
}

.wf-empty-history {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-3);
  padding: var(--sp-5);
  border: 1px dashed var(--line-strong);
  border-radius: var(--r-md);
  color: var(--muted);
}

.wf-empty-history > svg {
  width: 24px;
  height: 24px;
}

.wf-empty-history strong {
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

.wf-notice.is-warning {
  border-color: color-mix(in srgb, var(--warn) 50%, var(--line));
  background: color-mix(in srgb, var(--warn) 7%, var(--bg-2));
  color: var(--warn);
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
  .wf-overview {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .wf-detail {
    padding: var(--sp-3);
  }

  .wf-head,
  .wf-card {
    padding: var(--sp-3);
  }

  .wf-run-facts {
    display: none;
  }
}
</style>
