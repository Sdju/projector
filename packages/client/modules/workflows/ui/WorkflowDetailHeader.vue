<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import type { WorkflowDescriptor } from "@ai-projector/core/modules/workflows/index.ts";
import { sourceLabel } from "../model/presentation.ts";
import { relativeProjectPath } from "../model/store.ts";

defineProps<{
  workflow: WorkflowDescriptor;
  projectId?: string;
  boundSlots: string[];
  busy: boolean;
}>();
const emit = defineEmits<{
  openFile: [path: string];
  openSlots: [];
  fork: [target: "project" | "user"];
}>();
</script>

<template>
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
        @click="emit('fork', 'project')"
      >
        <ProjectorIcon name="git-fork" />Форк в проект
      </UiButton>
      <UiButton v-if="workflow.forkable" size="sm" :busy="busy" @click="emit('fork', 'user')">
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
</template>

<style scoped>
.wf-head,
.wf-head-main,
.wf-head-row,
.wf-actions {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.wf-head {
  justify-content: space-between;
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
.wf-workflow-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  border: 1px solid var(--line-strong);
  background: var(--active);
  color: var(--accent);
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
.wf-notice p {
  margin: 2px 0 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: var(--lh);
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
@media (max-width: 600px) {
  .wf-head {
    padding: var(--sp-3);
  }
}
</style>
