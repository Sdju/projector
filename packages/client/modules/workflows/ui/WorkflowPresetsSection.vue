<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiSidebarSection from "../../../common/ui/UiSidebarSection.vue";
import type { AgentPresetView } from "@ai-projector/core/modules/agent-preset/index.ts";
import { presetBindsCanvas } from "../../agent-presets/index.ts";

defineProps<{
  presets: AgentPresetView[];
  busyId: string | null;
  open: boolean;
}>();
const emit = defineEmits<{ toggle: []; pick: [preset: AgentPresetView] }>();
</script>

<template>
  <UiSidebarSection title="Пресеты" :count="presets.length" :open="open" @toggle="emit('toggle')">
    <div
      v-for="preset in presets"
      :key="`${preset.source}-${preset.id}`"
      class="wf-aside-row is-clickable"
      @click="emit('pick', preset)"
    >
      <ProjectorIcon name="waypoints" :size="14" class="wf-aside-icon" />
      <div class="wf-aside-row-main">
        <div class="wf-aside-row-title">
          <span class="wf-aside-row-title-text">{{ preset.title }}</span>
          <UiBadge v-if="presetBindsCanvas(preset)" tone="info">Canvas</UiBadge>
          <UiBadge v-else-if="preset.form" tone="info">форма</UiBadge>
        </div>
        <div class="wf-aside-row-sub">
          {{ preset.description || preset.workflowId }}
        </div>
      </div>
      <div class="wf-aside-row-actions" @click.stop>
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
