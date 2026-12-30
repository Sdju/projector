<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiButton } from "../../ui/UiButton/index.ts";
import { UiStat } from "../../ui/UiStat/index.ts";
import { useCommandScope } from "../../ui/commands/index.ts";
import { useTabReadout } from "../../ui/runtime/index.ts";
import { Field } from "../../agent-widgets/field/index.ts";
import { forkWorkflowScript, saveWorkflowDefaults, startWorkflowRun } from "../api/client.ts";
import { sourceLabel } from "../model/presentation.ts";
import { relativeProjectPath, useWorkflowsStore } from "../model/store.ts";
import WorkflowInputEditor from "./WorkflowInputEditor.vue";
import WorkflowDetailHeader from "./WorkflowDetailHeader.vue";
import WorkflowDetailHistory from "./WorkflowDetailHistory.vue";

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
const formValues = ref<Record<string, unknown>>({});
const inputEditor = ref<InstanceType<typeof WorkflowInputEditor>>();
const busy = ref(false);
const actionError = ref("");
const runError = ref("");
const defaultsNotice = ref("");

const workflow = computed(() =>
  catalog.value?.workflows.find((item) => item.id === props.workflowId),
);
const launchForm = computed(() => workflow.value?.launchForm);
const editorKey = computed(() =>
  JSON.stringify([
    props.projectId,
    props.workflowId,
    workflow.value?.hash,
    workflow.value?.savedInput,
  ]),
);
const canRun = computed(() =>
  Boolean(
    workflow.value?.trusted && !workflow.value.error && workflow.value.slot !== "git.mergeWorktree",
  ),
);

watch(
  [editorKey, () => !!launchForm.value],
  () => {
    formValues.value = Object.fromEntries(
      (launchForm.value?.fields ?? []).map((field) => [
        field.name,
        workflow.value?.savedInput?.[field.name] ?? field.initial,
      ]),
    );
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

function currentInput() {
  return launchForm.value ? formValues.value : inputEditor.value?.readInput();
}

async function handleRun(): Promise<void> {
  if (!canRun.value || busy.value) return;
  runError.value = "";
  busy.value = true;
  try {
    const run = await startWorkflowRun({
      workflowId: props.workflowId,
      projectId: props.projectId,
      input: currentInput(),
      ...(workflow.value?.savedInput && { useDefaults: false }),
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
  enabled: () => canRun.value && !busy.value,
  run: () => {
    if (launchControls.value?.reportValidity()) return handleRun();
  },
});

const configurable = computed(
  () => !!launchForm.value || workflow.value?.inputSchema?.type === "object",
);
for (const reset of [false, true]) {
  commands.scope.registerCommand({
    id: reset ? "ide.workflow.defaults.reset" : "ide.workflow.defaults.save",
    title: reset
      ? "Сбросить параметры workflow по умолчанию"
      : "Сохранить параметры workflow по умолчанию",
    description: reset
      ? "Восстанавливает исходные значения формы запуска workflow."
      : "Использует текущие параметры при следующих запусках workflow в этом проекте.",
    palette: false,
    enabled: () =>
      canRun.value && !busy.value && (reset ? !!workflow.value?.savedInput : configurable.value),
    async run() {
      if (!reset && !launchControls.value?.reportValidity()) return;
      runError.value = "";
      busy.value = true;
      try {
        const input = reset ? null : currentInput();
        if (!reset && (!input || typeof input !== "object" || Array.isArray(input)))
          throw new Error("Для сохранения нужен объект параметров.");
        defaultsNotice.value = "";
        await saveWorkflowDefaults(props.workflowId, props.projectId, input);
        await refresh();
        defaultsNotice.value = reset
          ? "Исходные значения восстановлены"
          : props.projectId
            ? "Сохранено для проекта"
            : "Сохранено для запусков вне проекта";
      } catch (cause) {
        runError.value = cause instanceof Error ? cause.message : String(cause);
      } finally {
        busy.value = false;
      }
    },
  });
}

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
      <WorkflowDetailHeader
        :workflow="workflow"
        :project-id="projectId"
        :bound-slots="boundSlots"
        :busy="busy"
        @open-file="emit('openFile', $event)"
        @open-slots="emit('openSlots')"
        @fork="handleFork"
      />

      <section v-if="workflow.slot === 'git.mergeWorktree'" class="wf-card">
        Для запуска выберите «Принять изменения» в Canvas или влейте рабочую копию из задания или
        чата.
      </section>
      <section v-else class="wf-card wf-launch-card">
        <form
          ref="launchControls"
          class="wf-launch-form"
          @input="runError = defaultsNotice = ''"
          @submit.prevent="commands.run('ide.workflow.launch.submit')"
        >
          <fieldset class="wf-launch-fields" :disabled="!canRun || busy">
            <WorkflowInputEditor
              :key="editorKey"
              ref="inputEditor"
              :saved-input="workflow.savedInput"
              :schema="launchForm ? undefined : workflow.inputSchema"
              :project-id="projectId"
              :workflow-id="workflowId"
            >
              <template v-if="launchForm" #default>
                <div class="wf-custom-fields">
                  <Field
                    v-for="field in launchForm.fields"
                    :key="field.name"
                    v-bind="field"
                    v-model="formValues[field.name]"
                    :class="{
                      'wf-custom-wide': field.type === 'checks' || field.type === 'textarea',
                    }"
                  />
                </div>
              </template>
            </WorkflowInputEditor>
          </fieldset>
          <div class="wf-launch-footer">
            <span v-if="defaultsNotice && !runError" role="status">{{ defaultsNotice }}</span>
            <p v-if="runError" class="wf-input-error" role="alert">{{ runError }}</p>
            <UiButton
              v-if="workflow.savedInput"
              size="sm"
              :disabled="busy || !canRun"
              class="wf-defaults-reset"
              title="Вернуть исходные параметры workflow"
              @click="commands.run('ide.workflow.defaults.reset')"
              >Сбросить значения</UiButton
            >
            <UiButton
              v-if="configurable"
              size="sm"
              class="wf-defaults-save"
              :disabled="busy || !canRun"
              :title="
                projectId
                  ? 'Для следующих запусков в этом проекте, включая запуск из IDE'
                  : 'Для следующих запусков вне проекта'
              "
              @click="commands.run('ide.workflow.defaults.save')"
              >{{
                workflow.savedInput ? "Обновить по умолчанию" : "Сохранить по умолчанию"
              }}</UiButton
            >
            <UiButton appearance="solid" type="submit" :disabled="!canRun" :busy="busy">
              <ProjectorIcon name="play" />{{ launchForm?.submitLabel ?? "Запустить workflow" }}
            </UiButton>
          </div>
        </form>
      </section>

      <section class="wf-overview" aria-label="Сведения о workflow">
        <UiStat label="Всего запусков" :value="workflowRuns.length" />
        <UiStat label="Активные" :value="activeRunCount" />
        <UiStat label="Источник" :value="sourceLabel(workflow.source)" />
        <UiStat label="Слоты IDE" :value="boundSlots.length" />
      </section>

      <WorkflowDetailHistory
        :runs="workflowRuns"
        @open-run="(id, title) => emit('openRun', id, title)"
      />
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

.wf-card h3 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-md);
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

.wf-input-error {
  flex: 1 1 16rem;
  margin: 0;
  color: var(--err);
  font-size: var(--fs-xs);
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.wf-launch-footer {
  position: sticky;
  bottom: calc(-1 * var(--sp-4));
  z-index: 1;
  justify-content: flex-end;
  margin-bottom: calc(-1 * var(--sp-4));
  padding: var(--sp-3) 0 var(--sp-4);
  border-top: 1px solid var(--line);
  background: var(--bg-2);
}

.wf-custom-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: var(--sp-3) var(--sp-4);
}

.wf-custom-wide {
  grid-column: 1 / -1;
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
}
</style>
