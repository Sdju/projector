<script setup lang="ts">
import type {
  WorkflowCatalog,
  WorkflowRunSummary,
  WorkflowSlotId,
} from "@ai-projector/core/modules/workflows/index.ts";
import { workflowSlotBinding } from "../model/panel.ts";

defineProps<{
  projectId?: string;
  catalog: WorkflowCatalog | null;
  runs: WorkflowRunSummary[];
  selectedRunId?: string;
  busy: boolean;
}>();
const emit = defineEmits<{
  refresh: [];
  openWorkflow: [workflowId: string, title: string];
  fork: [sourceId: string, target: "user" | "project"];
  slotChange: [slot: WorkflowSlotId, value: string];
  trust: [trusted: boolean];
  selectRun: [runId: string];
}>();
</script>

<template>
  <aside class="wf-sidebar">
    <section class="wf-section">
      <div class="wf-section-head">
        <h3>Workflows</h3>
        <button type="button" class="wf-btn" @click="emit('refresh')">Обновить</button>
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
        <button type="button" class="wf-btn wf-btn-primary" @click="emit('trust', true)">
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
              @click="emit('fork', wf.id, 'project')"
            >
              Форк в проект
            </button>
            <button
              v-if="wf.forkable"
              type="button"
              class="wf-btn"
              :disabled="busy"
              @click="emit('fork', wf.id, 'user')"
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
          :value="workflowSlotBinding(catalog, slot.id)"
          @change="emit('slotChange', slot.id, ($event.target as HTMLSelectElement).value)"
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
          :class="{ 'is-active': selectedRunId === run.id }"
          @click="emit('selectRun', run.id)"
        >
          <span class="wf-run-title">{{ run.workflowTitle }}</span>
          <span class="wf-status" :class="`is-${run.status}`">{{ run.status }}</span>
        </button>
      </div>
    </section>
  </aside>
</template>

<style scoped>
.wf-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.wf-section-head {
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
.wf-slot-id {
  font-size: 11px;
  opacity: 0.7;
}
.wf-card-desc {
  font-size: 12px;
  opacity: 0.85;
}
.wf-card-actions {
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
.wf-select {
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
.wf-trust-banner {
  border: 1px solid var(--border, rgba(128, 128, 128, 0.3));
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.wf-card-err {
  color: #f87171;
  font-size: 12px;
}
</style>
