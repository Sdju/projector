<script setup lang="ts">
import { computed, ref, watch } from "vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiStatusDot from "../../../common/ui/UiStatusDot.vue";
import { useTabReadout } from "../../../common/utilities/tab-readout.ts";
import { forkWorkflowScript, startWorkflowRun } from "../api/client.ts";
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
const busy = ref(false);
const actionError = ref("");

const workflow = computed(() =>
  catalog.value?.workflows.find((item) => item.id === props.workflowId),
);

const workflowRuns = computed(() =>
  runs.value.filter((item) => item.workflowId === props.workflowId),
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

async function handleRun(): Promise<void> {
  actionError.value = "";
  busy.value = true;
  try {
    const raw = inputJson.value.trim();
    const parsedInput = raw ? JSON.parse(raw) : undefined;
    const run = await startWorkflowRun({
      workflowId: props.workflowId,
      projectId: props.projectId,
      input: parsedInput,
    });
    await refresh();
    emit("openRun", run.id, run.workflowTitle);
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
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
    <div v-if="actionError" class="wf-error">{{ actionError }}</div>

    <template v-if="workflow">
      <header class="wf-head">
        <div>
          <div class="wf-head-row">
            <h2>{{ workflow.title }}</h2>
            <UiBadge>{{ workflow.source }}</UiBadge>
            <UiBadge v-for="slot in boundSlots" :key="slot" tone="info" mono>{{ slot }}</UiBadge>
          </div>
          <div class="wf-sub">{{ workflow.id }}</div>
          <p v-if="workflow.description" class="wf-desc">{{ workflow.description }}</p>
        </div>

        <div class="wf-actions">
          <UiButton
            v-if="relativeProjectPath(workflow.filePath)"
            size="sm"
            @click="emit('openFile', relativeProjectPath(workflow.filePath)!)"
          >
            Открыть код
          </UiButton>
          <UiButton
            v-if="workflow.forkable && projectId"
            size="sm"
            :busy="busy"
            @click="handleFork('project')"
          >
            Форк в проект
          </UiButton>
          <UiButton v-if="workflow.forkable" size="sm" :busy="busy" @click="handleFork('user')">
            Форк глобально
          </UiButton>
          <UiButton size="sm" appearance="quiet" @click="emit('openSlots')">Слоты IDE</UiButton>
        </div>
      </header>

      <div v-if="workflow.error" class="wf-error">{{ workflow.error }}</div>

      <section class="wf-card">
        <div class="wf-label">Входные данные (JSON)</div>
        <UiControl
          v-model="inputJson"
          as="textarea"
          appearance="inset"
          mono
          rows="4"
          aria-label="Входные данные workflow"
        />
        <div class="wf-actions">
          <UiButton
            appearance="solid"
            size="sm"
            :disabled="!workflow.trusted || Boolean(workflow.error)"
            :busy="busy"
            @click="handleRun"
          >
            Запустить Workflow
          </UiButton>
        </div>
      </section>

      <section class="wf-card">
        <div class="wf-label">История запусков ({{ workflowRuns.length }})</div>
        <div v-if="workflowRuns.length" class="wf-run-list">
          <button
            v-for="run in workflowRuns"
            :key="run.id"
            type="button"
            class="wf-run-row"
            @click="emit('openRun', run.id, run.workflowTitle)"
          >
            <UiStatusDot :tone="statusDotTone(run.status)" />
            <span class="wf-run-id">#{{ run.id.slice(0, 6) }}</span>
            <span class="wf-run-steps">{{ run.stepCount }} ш.</span>
            <span class="wf-run-status">{{ statusLabel(run.status) }}</span>
          </button>
        </div>
        <div v-else class="wf-muted">Запусков пока не было</div>
      </section>
    </template>

    <div v-else class="wf-muted">Workflow «{{ workflowId }}» не найден.</div>
  </div>
</template>

<style scoped>
.wf-detail {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  height: 100%;
  overflow: auto;
}

.wf-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
}

.wf-head-row,
.wf-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.wf-head h2 {
  margin: 0;
  font-size: 16px;
}

.wf-sub,
.wf-muted {
  font-size: var(--fs-xs);
  color: var(--muted);
}

.wf-desc {
  margin: 6px 0 0;
  font-size: var(--fs-sm);
}

.wf-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-md, 8px);
}

.wf-label {
  font-size: var(--fs-2xs);
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.wf-run-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.wf-run-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: var(--fs-xs);
}

.wf-run-row:hover {
  background: var(--bg-2, rgba(128, 128, 128, 0.1));
}

.wf-run-id {
  font-family: var(--mono);
}

.wf-run-status {
  margin-left: auto;
  color: var(--muted);
}

.wf-error {
  color: var(--danger, #f87171);
  font-size: var(--fs-xs);
}
</style>
