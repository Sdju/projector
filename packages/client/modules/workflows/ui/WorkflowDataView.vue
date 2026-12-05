<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import { formatWorkflowJson, workflowValueSummary } from "../model/presentation.ts";
import WorkflowValueNode from "./WorkflowValueNode.vue";

const props = defineProps<{
  title: string;
  value: unknown;
  description?: string;
}>();

const raw = ref(false);
const copyState = ref<"idle" | "done" | "error">("idle");
let copyTimer: ReturnType<typeof setTimeout> | undefined;

async function copyValue(): Promise<void> {
  try {
    await navigator.clipboard.writeText(formatWorkflowJson(props.value));
    copyState.value = "done";
  } catch {
    copyState.value = "error";
  }
  if (copyTimer) clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    copyState.value = "idle";
  }, 2000);
}

onBeforeUnmount(() => {
  if (copyTimer) clearTimeout(copyTimer);
});
</script>

<template>
  <div class="wf-data-view">
    <div class="wf-data-head">
      <div class="wf-data-title">
        <strong>{{ title }}</strong>
        <span>{{ workflowValueSummary(value) }}</span>
      </div>
      <div class="wf-data-actions">
        <div class="wf-data-modes" aria-label="Представление данных">
          <UiButton size="sm" shape="chip" :active="!raw" @click="raw = false">Данные</UiButton>
          <UiButton size="sm" shape="chip" :active="raw" @click="raw = true">JSON</UiButton>
        </div>
        <UiButton
          size="sm"
          shape="icon"
          :title="copyState === 'done' ? 'Скопировано' : 'Скопировать значение'"
          :aria-label="copyState === 'done' ? 'Скопировано' : 'Скопировать значение'"
          @click="copyValue"
        >
          <ProjectorIcon :name="copyState === 'done' ? 'check' : 'copy'" />
        </UiButton>
      </div>
    </div>
    <p v-if="description" class="wf-data-description">{{ description }}</p>
    <span v-if="copyState === 'error'" class="wf-data-copy-error">
      Браузер не разрешил доступ к буферу обмена
    </span>
    <pre v-if="raw" class="wf-data-raw">{{ formatWorkflowJson(value) }}</pre>
    <WorkflowValueNode v-else :value="value" class="wf-data-tree" />
  </div>
</template>

<style scoped>
.wf-data-view {
  display: grid;
  gap: var(--sp-2);
  min-width: 0;
}

.wf-data-head,
.wf-data-actions,
.wf-data-title,
.wf-data-modes {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}

.wf-data-head {
  justify-content: space-between;
  flex-wrap: wrap;
}

.wf-data-title {
  min-width: 0;
  flex-wrap: wrap;
}

.wf-data-title strong {
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 600;
}

.wf-data-title > span {
  color: var(--muted);
  font-size: var(--fs-2xs);
}

.wf-data-actions {
  margin-left: auto;
}

.wf-data-modes {
  gap: var(--sp-1);
}

.wf-data-description,
.wf-data-copy-error {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: var(--lh);
}

.wf-data-copy-error {
  color: var(--err);
}

.wf-data-tree,
.wf-data-raw {
  max-height: 360px;
  margin: 0;
  padding: var(--sp-3);
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-sunken);
}

.wf-data-raw {
  color: var(--text-2);
  font: var(--fs-xs) var(--mono);
  line-height: var(--lh);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
