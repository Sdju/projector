<script setup lang="ts">
import { computed, ref } from "vue";
import type {
  WorkflowDescriptor,
  WorkflowSlotId,
} from "@ai-projector/core/modules/workflows/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiStat from "../../../common/ui/UiStat.vue";
import { useTabReadout } from "../../../common/utilities/tab-readout.ts";
import { forkWorkflowScript, setWorkflowSlot } from "../api/client.ts";
import { sourceLabel } from "../model/presentation.ts";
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
const overriddenCount = computed(
  () => (catalog.value?.bindings ?? []).filter((binding) => binding.override).length,
);
const assignedCount = computed(
  () => (catalog.value?.bindings ?? []).filter((binding) => binding.workflowId).length,
);

function currentOverride(slot: WorkflowSlotId): string {
  const entry = catalog.value?.bindings.find((item) => item.slot === slot);
  return entry?.override ? entry.workflowId : "";
}

function activeWorkflowId(slot: WorkflowSlotId): string | undefined {
  return catalog.value?.bindings.find((item) => item.slot === slot)?.workflowId;
}

function activeWorkflow(slot: WorkflowSlotId): WorkflowDescriptor | undefined {
  const id = activeWorkflowId(slot);
  return catalog.value?.workflows.find((workflow) => workflow.id === id);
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
      <div class="wf-slots-heading">
        <div class="wf-slots-icon"><ProjectorIcon name="puzzle" /></div>
        <div>
          <span class="wf-eyebrow">Точки расширения Projector</span>
          <h2>Слоты Workflows IDE</h2>
          <p class="wf-sub">
            Подключайте свои сценарии к действиям IDE. Projector передаёт контекст действия на вход
            и использует результат workflow.
          </p>
        </div>
      </div>
      <UiButton size="sm" @click="refresh"> <ProjectorIcon name="refresh-cw" />Обновить </UiButton>
    </header>

    <section class="wf-slots-stats" aria-label="Сводка слотов">
      <UiStat label="Всего слотов" :value="catalog?.slots.length ?? 0" />
      <UiStat label="Назначено" :value="assignedCount" />
      <UiStat
        label="Переопределено"
        :value="overriddenCount"
        hint="остальные используют встроенный сценарий"
      />
    </section>

    <div v-if="actionError" class="wf-notice" role="alert">
      <ProjectorIcon name="circle-alert" />{{ actionError }}
    </div>

    <div class="wf-slots-list">
      <section v-for="(slot, index) in catalog?.slots ?? []" :key="slot.id" class="wf-slot-card">
        <div class="wf-slot-number">{{ String(index + 1).padStart(2, "0") }}</div>
        <div class="wf-slot-body">
          <div class="wf-slot-info">
            <div class="wf-slot-title">
              <h3>{{ slot.title }}</h3>
              <UiBadge v-if="currentOverride(slot.id)" tone="info">Переопределён</UiBadge>
              <UiBadge v-else>По умолчанию</UiBadge>
            </div>
            <code class="wf-slot-id">{{ slot.id }}</code>
            <p class="wf-slot-description">{{ slot.description }}</p>
          </div>

          <div v-if="activeWorkflowId(slot.id)" class="wf-active-workflow">
            <div class="wf-active-icon"><ProjectorIcon name="workflow" /></div>
            <div class="wf-active-copy">
              <span>Сейчас выполняется</span>
              <strong>{{ activeWorkflow(slot.id)?.title ?? activeWorkflowId(slot.id) }}</strong>
              <code>{{ activeWorkflowId(slot.id) }}</code>
            </div>
            <UiBadge v-if="activeWorkflow(slot.id)" tone="info">
              {{ sourceLabel(activeWorkflow(slot.id)!.source) }}
            </UiBadge>
          </div>
          <div v-else class="wf-no-workflow">
            <ProjectorIcon name="circle-slash" />Workflow не назначен — действие использует штатное
            поведение IDE.
          </div>

          <div class="wf-slot-controls">
            <label class="wf-slot-select">
              <span>Переопределить сценарий</span>
              <UiControl
                as="select"
                appearance="inset"
                :model-value="currentOverride(slot.id)"
                :disabled="busySlot === slot.id"
                :aria-label="`Workflow для слота ${slot.title}`"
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
            </label>
            <div class="wf-slot-actions">
              <UiButton
                v-if="activeWorkflowId(slot.id)"
                size="sm"
                @click="
                  emit('openWorkflow', activeWorkflowId(slot.id)!, activeWorkflow(slot.id)?.title)
                "
              >
                Открыть workflow<ProjectorIcon name="arrow-right" />
              </UiButton>
              <UiButton
                v-if="slot.builtinWorkflowId"
                size="sm"
                :busy="busySlot === slot.id"
                @click="handleForkBuiltin(slot.id, slot.builtinWorkflowId)"
              >
                <ProjectorIcon name="git-fork" />Форкнуть и назначить
              </UiButton>
            </div>
          </div>
        </div>
      </section>
    </div>

    <div v-if="catalog && !catalog.slots.length" class="wf-empty">
      <ProjectorIcon name="puzzle" />Доступных слотов пока нет.
    </div>
  </div>
</template>

<style scoped>
.wf-slots {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  padding: var(--sp-4);
  height: 100%;
  overflow: auto;
  color: var(--text-2);
}

.wf-slots-head,
.wf-slots-heading,
.wf-slot-title,
.wf-slot-actions,
.wf-no-workflow {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}

.wf-slots-head {
  justify-content: space-between;
  align-items: flex-start;
  gap: var(--sp-4);
  padding: var(--sp-4);
  border: 1px solid var(--line-strong);
  border-radius: var(--r-lg);
  background: linear-gradient(120deg, var(--bg-2), var(--bg));
}

.wf-slots-heading {
  align-items: flex-start;
  gap: var(--sp-3);
}

.wf-slots-icon,
.wf-active-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  border: 1px solid var(--line-strong);
  background: var(--active);
  color: var(--accent);
}

.wf-slots-icon {
  width: 42px;
  height: 42px;
  border-radius: var(--r-lg);
}

.wf-slots-icon svg {
  width: 21px;
  height: 21px;
}

.wf-slots-head h2 {
  margin: 2px 0 0;
  color: var(--text);
  font-size: var(--fs-lg);
}

.wf-eyebrow {
  color: var(--muted);
  font-size: var(--fs-2xs);
  letter-spacing: var(--track-label);
  text-transform: uppercase;
}

.wf-sub {
  max-width: 700px;
  margin: var(--sp-1) 0 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: var(--lh);
}

.wf-slots-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--sp-2);
}

.wf-slots-stats > * {
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}

.wf-slots-list {
  display: grid;
  gap: var(--sp-3);
}

.wf-slot-card {
  display: flex;
  gap: var(--sp-4);
  padding: var(--sp-4);
  border: 1px solid var(--line-strong);
  border-radius: var(--r-lg);
  background: var(--bg-2);
}

.wf-slot-number {
  color: var(--line-strong);
  font: var(--fs-xl) var(--mono);
  line-height: 1;
}

.wf-slot-body {
  display: grid;
  gap: var(--sp-3);
  min-width: 0;
  flex: 1;
}

.wf-slot-info h3 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-md);
}

.wf-slot-id,
.wf-active-copy code {
  color: var(--muted);
  font: var(--fs-2xs) var(--mono);
  overflow-wrap: anywhere;
}

.wf-slot-description {
  margin: var(--sp-1) 0 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: var(--lh);
}

.wf-active-workflow {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-3);
  border: 1px solid color-mix(in srgb, var(--info) 35%, var(--line));
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--info) 5%, var(--bg));
}

.wf-active-icon {
  width: 32px;
  height: 32px;
  border-radius: var(--r-md);
  color: var(--info);
}

.wf-active-icon svg {
  width: 16px;
  height: 16px;
}

.wf-active-copy {
  display: grid;
  gap: 1px;
  min-width: 0;
  flex: 1;
}

.wf-active-copy > span {
  color: var(--muted);
  font-size: var(--fs-2xs);
}

.wf-active-copy strong {
  color: var(--text);
  font-size: var(--fs-sm);
}

.wf-no-workflow {
  padding: var(--sp-3);
  border: 1px dashed var(--line-strong);
  border-radius: var(--r-md);
  color: var(--muted);
  font-size: var(--fs-xs);
}

.wf-no-workflow svg {
  width: 16px;
  height: 16px;
}

.wf-slot-controls {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
}

.wf-slot-select {
  display: grid;
  gap: var(--sp-1);
  min-width: min(100%, 360px);
  flex: 1;
}

.wf-slot-select > span {
  color: var(--muted);
  font-size: var(--fs-2xs);
}

.wf-slot-select :deep(select) {
  width: 100%;
  box-sizing: border-box;
}

.wf-notice {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-3);
  border: 1px solid color-mix(in srgb, var(--err) 50%, var(--line));
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--err) 7%, var(--bg-2));
  color: var(--err);
  font-size: var(--fs-xs);
}

.wf-notice svg,
.wf-empty svg {
  width: 17px;
  height: 17px;
}

.wf-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-2);
  padding: var(--sp-5);
  color: var(--muted);
  font-size: var(--fs-sm);
}

@media (max-width: 650px) {
  .wf-slots {
    padding: var(--sp-3);
  }

  .wf-slots-head,
  .wf-slot-card {
    padding: var(--sp-3);
  }

  .wf-slots-stats {
    grid-template-columns: 1fr;
  }

  .wf-slot-number {
    display: none;
  }

  .wf-active-workflow {
    align-items: flex-start;
    flex-wrap: wrap;
  }
}
</style>
