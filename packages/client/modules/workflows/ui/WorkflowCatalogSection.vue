<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiSidebarSection from "../../../common/ui/UiSidebarSection.vue";
import type {
  WorkflowDescriptor,
  WorkflowSource,
} from "@ai-projector/core/modules/workflows/index.ts";
import { relativeProjectPath } from "../model/store.ts";

defineProps<{
  groups: { key: WorkflowSource; label: string; items: WorkflowDescriptor[] }[];
  busyId: string | null;
  projectId?: string;
  hasLeadingSections: boolean;
  isSectionOpen: (key: string) => boolean;
  boundSlotFor: (workflowId: string) => string | undefined;
}>();
const emit = defineEmits<{
  toggle: [key: string];
  openWorkflow: [workflowId: string, title?: string];
  openOrForkCode: [workflow: WorkflowDescriptor];
  quickRun: [workflow: WorkflowDescriptor];
}>();
</script>

<template>
  <UiSidebarSection
    v-for="(group, index) in groups"
    :key="group.key"
    :title="group.label"
    :count="group.items.length"
    :bordered="index > 0 || hasLeadingSections"
    :open="isSectionOpen(`group:${group.key}`)"
    @toggle="emit('toggle', `group:${group.key}`)"
  >
    <div
      v-for="wf in group.items"
      :key="wf.id"
      class="wf-aside-row is-clickable"
      @click="emit('openWorkflow', wf.id, wf.title)"
    >
      <ProjectorIcon name="waypoints" :size="14" class="wf-aside-icon" />
      <div class="wf-aside-row-main">
        <div class="wf-aside-row-title">
          <span class="wf-aside-row-title-text">{{ wf.title }}</span>
          <UiBadge v-if="boundSlotFor(wf.id)" tone="info" mono>
            {{ boundSlotFor(wf.id) }}
          </UiBadge>
        </div>
        <div class="wf-aside-row-sub">
          {{ wf.error ? wf.error : wf.id }}
        </div>
      </div>
      <div class="wf-aside-row-actions" @click.stop>
        <UiButton
          v-if="relativeProjectPath(wf.filePath) || (wf.forkable && projectId)"
          shape="icon"
          size="sm"
          :title="relativeProjectPath(wf.filePath) ? 'Открыть код' : 'Форкнуть в проект'"
          @click="emit('openOrForkCode', wf)"
        >
          <ProjectorIcon name="code" :size="13" />
        </UiButton>
        <UiButton
          v-if="wf.launchForm || wf.inputSchema !== undefined"
          shape="icon"
          size="sm"
          title="Параметры запуска"
          :aria-label="`Параметры запуска: ${wf.title}`"
          @click="emit('openWorkflow', wf.id, wf.title)"
        >
          <ProjectorIcon name="settings" :size="13" />
        </UiButton>
        <UiButton
          v-else
          shape="icon"
          size="sm"
          :disabled="!wf.trusted || Boolean(wf.error) || busyId === wf.id"
          :busy="busyId === wf.id"
          title="Запустить"
          @click="emit('quickRun', wf)"
        >
          <ProjectorIcon name="play" :size="13" />
        </UiButton>
      </div>
    </div>
  </UiSidebarSection>
</template>

<style scoped>
.wf-aside-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 6px var(--sp-3);
  transition: background var(--t-fast);
}
.wf-aside-row.is-clickable {
  cursor: pointer;
}
.wf-aside-row.is-clickable:hover {
  background: var(--hover);
}
.wf-aside-icon {
  color: var(--muted);
  flex-shrink: 0;
}
.wf-aside-row-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.wf-aside-row-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text);
}
.wf-aside-row-title-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wf-aside-row-sub {
  font-size: var(--fs-2xs);
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.wf-aside-row-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
</style>
