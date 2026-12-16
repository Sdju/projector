<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiStatusDot from "../../../common/ui/UiStatusDot.vue";
import type { WorkflowRunSummary } from "@ai-projector/core/modules/workflows/index.ts";
import {
  formatWorkflowDuration,
  formatWorkflowTime,
  runStatusTone,
} from "../model/presentation.ts";
import { statusDotTone, statusLabel } from "../model/store.ts";

defineProps<{ runs: WorkflowRunSummary[] }>();
const emit = defineEmits<{ openRun: [runId: string, title?: string] }>();
</script>

<template>
  <section class="wf-card wf-history-card">
    <div class="wf-section-head">
      <div>
        <h3>История запусков</h3>
        <p>Последние выполнения со статусами и длительностью</p>
      </div>
      <UiBadge>{{ runs.length }}</UiBadge>
    </div>
    <div v-if="runs.length" class="wf-run-list">
      <button
        v-for="run in runs"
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
            <span :class="`is-${runStatusTone(run.status)}`">{{ statusLabel(run.status) }}</span>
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

<style scoped>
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
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.wf-card h3 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-md);
}
.wf-section-head p,
.wf-empty-history p {
  margin: 2px 0 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: var(--lh);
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
@media (max-width: 600px) {
  .wf-card {
    padding: var(--sp-3);
  }
  .wf-run-facts {
    display: none;
  }
}
</style>
