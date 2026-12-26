<script setup lang="ts">
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiBadge } from "../../ui/UiBadge/index.ts";
import { UiButton } from "../../ui/UiButton/index.ts";
import { UiSidebarSection } from "../../ui/UiSidebarSection/index.ts";
import type {
  WorkflowDescriptor,
  WorkflowSource,
} from "@ai-projector/core/modules/workflows/index.ts";
import { relativeProjectPath } from "../model/store.ts";
import WorkflowAsideRow from "./WorkflowAsideRow.vue";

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
    <WorkflowAsideRow
      v-for="wf in group.items"
      :key="wf.id"
      :title="wf.title"
      :subtitle="wf.error ? wf.error : wf.id"
      @click="emit('openWorkflow', wf.id, wf.title)"
    >
      <template #leading>
        <ProjectorIcon name="waypoints" :size="14" class="wf-aside-icon" />
      </template>
      <template #badges>
        <UiBadge v-if="boundSlotFor(wf.id)" tone="info" mono>
          {{ boundSlotFor(wf.id) }}
        </UiBadge>
      </template>
      <template #actions>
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
      </template>
    </WorkflowAsideRow>
  </UiSidebarSection>
</template>
