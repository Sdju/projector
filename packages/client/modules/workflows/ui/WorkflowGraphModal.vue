<script setup lang="ts">
import { computed } from "vue";
import type { WorkflowStepRecord } from "@ai-projector/core/modules/workflows/index.ts";
import { ImageModal } from "../../ui/ImageModal/index.ts";
import { computeWorkflowGraphLayout } from "../model/graph-layout.ts";
import WorkflowGraph from "./WorkflowGraph.vue";

const props = defineProps<{
  title: string;
  steps: WorkflowStepRecord[];
  selectedStepId?: string;
}>();
const emit = defineEmits<{
  close: [];
  select: [stepId: string];
}>();

const layout = computed(() => computeWorkflowGraphLayout(props.steps));
</script>

<template>
  <ImageModal
    class="workflow-graph-modal"
    :viewport-key="`${layout.width}x${layout.height}`"
    :width="layout.width"
    :height="layout.height"
    :alt="title"
    :label="title"
    region-label="Область схемы workflow"
    :background-controls="false"
    @close="emit('close')"
  >
    <WorkflowGraph
      class="workflow-graph-expanded"
      embedded
      :steps="steps"
      :selected-step-id="selectedStepId"
      @select="emit('select', $event)"
    />
  </ImageModal>
</template>

<style scoped>
.workflow-graph-modal :deep(.image-canvas) {
  background:
    radial-gradient(circle at 1px 1px, var(--line) 1px, transparent 0) 0 0 / 20px 20px,
    var(--bg-sunken);
}
.workflow-graph-modal :deep(.workflow-graph-expanded) {
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  border: 0;
  border-radius: 0;
  background: transparent;
}
</style>
