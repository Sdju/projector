<script setup lang="ts">
import { computed, ref } from "vue";
import type { WorkflowSlotId } from "@ai-projector/core/modules/workflows/index.ts";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import { useTabReadout } from "../../../common/utilities/tab-readout.ts";
import { forkWorkflowScript, setWorkflowSlot } from "../api/client.ts";
import { relativeProjectPath, useWorkflowsStore } from "../model/store.ts";

const props = defineProps<{
  projectId?: string;
}>();

const emit = defineEmits<{
  openWorkflow: [workflowId: string, title?: string];
  openFile: [path: string];
}>();

const { catalog, refresh } = useWorkflowsStore(() => props.projectId);
const actionError = ref("");
const busySlot = ref<string | null>(null);

const runnableWorkflows = computed(() =>
  (catalog.value?.workflows ?? []).filter((wf) => wf.trusted && !wf.error),
);

function currentOverride(slot: WorkflowSlotId): string {
  const entry = catalog.value?.bindings.find((item) => item.slot === slot);
  return entry?.override ? entry.workflowId : "";
}

function activeWorkflowId(slot: WorkflowSlotId): string | undefined {
  return catalog.value?.bindings.find((item) => item.slot === slot)?.workflowId;
}

useTabReadout(() => {
  const slots = catalog.value?.slots ?? [];
  return {
    text: [
      "Слоты Workflows IDE:",
      ...slots.map((slot) => `- ${slot.id}: ${activeWorkflowId(slot.id) ?? "не назначен"}`),
    ].join("\n"),
  };
});

async function handleSelect(slot: WorkflowSlotId, value: string): Promise<void> {
  actionError.value = "";
  busySlot.value = slot;
  try {
    await setWorkflowSlot(slot, value || null);
    await refresh();
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busySlot.value = null;
  }
}

async function handleForkBuiltin(slot: WorkflowSlotId, builtinId: string): Promise<void> {
  actionError.value = "";
  busySlot.value = slot;
  try {
    const created = await forkWorkflowScript({
      sourceId: builtinId,
      target: props.projectId ? "project" : "user",
      projectId: props.projectId,
    });
    await setWorkflowSlot(slot, created.workflowId);
    await refresh();
    const rel = relativeProjectPath(created.filePath);
    if (rel) emit("openFile", rel);
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busySlot.value = null;
  }
}
</script>

<template>
  <div class="wf-slots">
    <header class="wf-slots-head">
      <div>
        <h2>Слоты Workflows IDE</h2>
        <p class="wf-sub">
          Назначайте встроенные, пользовательские или проектные скрипты в точки расширения
          Projector.
        </p>
      </div>
      <UiButton size="sm" @click="refresh">Обновить</UiButton>
    </header>

    <div v-if="actionError" class="wf-error">{{ actionError }}</div>

    <div class="wf-slots-list">
      <section v-for="slot in catalog?.slots ?? []" :key="slot.id" class="wf-slot-card">
        <div class="wf-slot-info">
          <div class="wf-slot-title">
            <strong>{{ slot.title }}</strong>
            <UiBadge mono>{{ slot.id }}</UiBadge>
            <UiBadge v-if="currentOverride(slot.id)" tone="info">переопределён</UiBadge>
          </div>
          <div class="wf-sub">{{ slot.description }}</div>
        </div>

        <div class="wf-slot-controls">
          <UiControl
            as="select"
            appearance="inset"
            :model-value="currentOverride(slot.id)"
            :disabled="busySlot === slot.id"
            @update:model-value="handleSelect(slot.id, String($event ?? ''))"
          >
            <option value="">
              По умолчанию{{
                slot.builtinWorkflowId ? ` (${slot.builtinWorkflowId})` : " (не назначен)"
              }}
            </option>
            <option v-for="wf in runnableWorkflows" :key="wf.id" :value="wf.id">
              {{ wf.title }} ({{ wf.id }})
            </option>
          </UiControl>

          <UiButton
            v-if="activeWorkflowId(slot.id)"
            size="sm"
            @click="emit('openWorkflow', activeWorkflowId(slot.id)!)"
          >
            Открыть
          </UiButton>
          <UiButton
            v-if="slot.builtinWorkflowId"
            size="sm"
            :busy="busySlot === slot.id"
            @click="handleForkBuiltin(slot.id, slot.builtinWorkflowId)"
          >
            Форкнуть и назначить
          </UiButton>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.wf-slots {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  height: 100%;
  overflow: auto;
}

.wf-slots-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}

.wf-slots-head h2 {
  margin: 0;
  font-size: 16px;
}

.wf-sub {
  margin: 4px 0 0;
  font-size: var(--fs-xs);
  color: var(--muted);
}

.wf-slots-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.wf-slot-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-md, 8px);
}

.wf-slot-title,
.wf-slot-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.wf-error {
  color: var(--danger, #f87171);
  font-size: var(--fs-xs);
}
</style>
