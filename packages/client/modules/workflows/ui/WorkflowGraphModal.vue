<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type { WorkflowStepRecord } from "@ai-projector/core/modules/workflows/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import ImageViewport from "../../../common/ui/ImageViewport.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiDialog from "../../../common/ui/UiDialog.vue";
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

const dialog = ref<InstanceType<typeof UiDialog>>();
const layout = computed(() => computeWorkflowGraphLayout(props.steps));

let closing = false;
function close() {
  if (closing) return;
  closing = true;
  emit("close");
  dialog.value?.close();
}
function closed() {
  if (closing) return;
  closing = true;
  emit("close");
}
function cancel(event: Event) {
  event.preventDefault();
  close();
}
onMounted(() => dialog.value?.open());
</script>

<template>
  <UiDialog
    ref="dialog"
    class="workflow-graph-modal"
    :label="title"
    width="1400px"
    fullscreen
    flush
    dismiss-on-backdrop
    @cancel="cancel"
    @close="closed"
  >
    <div class="frame">
      <header class="modal-head">
        <span class="modal-title u-truncate" :title="title">{{ title }}</span>
        <UiButton
          shape="icon"
          class="workflow-graph-modal-close"
          aria-label="Закрыть"
          title="Закрыть"
          @click="close()"
        >
          <ProjectorIcon name="x" aria-hidden="true" />
        </UiButton>
      </header>
      <div class="stage">
        <ImageViewport
          :key="`${layout.width}x${layout.height}`"
          :width="layout.width"
          :height="layout.height"
          :alt="title"
          :label="title"
          region-label="Область схемы workflow"
          background="transparent"
          :background-controls="false"
        >
          <WorkflowGraph
            class="workflow-graph-expanded"
            embedded
            :steps="steps"
            :selected-step-id="selectedStepId"
            @select="emit('select', $event)"
          />
        </ImageViewport>
      </div>
    </div>
  </UiDialog>
</template>

<style scoped>
.frame {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: min(86dvh, 1000px);
  min-height: 0;
}
.modal-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-2) var(--sp-2) var(--sp-4);
  border-bottom: 1px solid var(--line);
  background: var(--theme-panel-background, var(--bg-2));
}
.modal-title {
  flex: 1;
  min-width: 0;
  font-size: var(--fs-xs);
  color: var(--text);
}
.stage {
  flex: 1;
  min-height: 0;
  display: flex;
  padding: var(--sp-2) 0 0;
}
.stage :deep(.image-canvas) {
  background:
    radial-gradient(circle at 1px 1px, var(--line) 1px, transparent 0) 0 0 / 20px 20px,
    var(--bg-sunken);
}
.stage :deep(.workflow-graph-expanded) {
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  border: 0;
  border-radius: 0;
  background: transparent;
}

@media (max-width: 700px), (max-height: 520px) and (max-width: 1000px) {
  .frame {
    height: 100dvh;
  }
  .modal-head {
    padding-top: max(var(--sp-2), env(safe-area-inset-top));
    padding-right: max(var(--sp-2), env(safe-area-inset-right));
    padding-left: max(var(--sp-4), env(safe-area-inset-left));
  }
  .workflow-graph-modal-close {
    min-width: 40px;
    min-height: 40px;
  }
  .stage {
    padding: 0;
  }
  .stage :deep(.view-controls) {
    padding-bottom: max(var(--sp-1), env(safe-area-inset-bottom));
    gap: var(--sp-1) var(--sp-2);
  }
}
</style>
