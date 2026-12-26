<script setup lang="ts">
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiBadge } from "../../ui/UiBadge/index.ts";
import { UiButton } from "../../ui/UiButton/index.ts";
import { UiSidebarSection } from "../../ui/UiSidebarSection/index.ts";
import type { AgentPresetView } from "@ai-projector/core/modules/agent-preset/index.ts";
import { presetBindsCanvas } from "../../agent-presets/index.ts";
import WorkflowAsideRow from "./WorkflowAsideRow.vue";

defineProps<{
  presets: AgentPresetView[];
  busyId: string | null;
  open: boolean;
}>();
const emit = defineEmits<{ toggle: []; pick: [preset: AgentPresetView] }>();
</script>

<template>
  <UiSidebarSection title="Пресеты" :count="presets.length" :open="open" @toggle="emit('toggle')">
    <WorkflowAsideRow
      v-for="preset in presets"
      :key="`${preset.source}-${preset.id}`"
      :title="preset.title"
      :subtitle="preset.description || preset.workflowId"
      @click="emit('pick', preset)"
    >
      <template #leading>
        <ProjectorIcon name="waypoints" :size="14" class="wf-aside-icon" />
      </template>
      <template #badges>
        <UiBadge v-if="presetBindsCanvas(preset)" tone="info">Canvas</UiBadge>
        <UiBadge v-else-if="preset.form" tone="info">форма</UiBadge>
      </template>
      <template #actions>
        <UiButton
          shape="icon"
          size="sm"
          :disabled="busyId === preset.id"
          :busy="busyId === preset.id"
          :title="
            presetBindsCanvas(preset)
              ? 'Открыть форму на Canvas'
              : preset.form
                ? 'Заполнить форму и запустить'
                : 'Запустить'
          "
          @click="emit('pick', preset)"
        >
          <ProjectorIcon
            :name="presetBindsCanvas(preset) || preset.form ? 'list-checks' : 'play'"
            :size="13"
          />
        </UiButton>
      </template>
    </WorkflowAsideRow>
  </UiSidebarSection>
</template>
