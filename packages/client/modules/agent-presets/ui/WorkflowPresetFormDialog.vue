<script setup lang="ts">
import { onMounted, ref } from "vue";
import type { AgentPresetView } from "@ai-projector/core/modules/agent-preset/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiDialog from "../../../common/ui/UiDialog.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import { AgentFormPanel } from "../../agent-turns/index.ts";

const props = defineProps<{
  preset: AgentPresetView;
  projectId?: string;
  busy?: boolean;
  error?: string;
}>();
const emit = defineEmits<{
  cancel: [];
  submit: [data: unknown];
}>();

const dialog = ref<InstanceType<typeof UiDialog>>();
let closing = false;

function close() {
  if (closing || props.busy) return;
  closing = true;
  emit("cancel");
  dialog.value?.close();
}
function closed() {
  if (closing) return;
  closing = true;
  emit("cancel");
}
function cancel(event: Event) {
  event.preventDefault();
  close();
}
function onSubmit(_text: string, data: unknown) {
  if (closing || props.busy) return;
  emit("submit", data);
}
onMounted(() => dialog.value?.open());
</script>

<template>
  <UiDialog
    ref="dialog"
    :label="preset.title"
    width="520px"
    dismiss-on-backdrop
    @cancel="cancel"
    @close="closed"
  >
    <header class="head">
      <div class="copy">
        <strong>{{ preset.title }}</strong>
        <span>{{ preset.description || preset.workflowId }}</span>
      </div>
      <UiButton shape="icon" size="sm" aria-label="Закрыть" title="Закрыть" @click="close()">
        <ProjectorIcon name="x" aria-hidden="true" />
      </UiButton>
    </header>
    <UiMessage v-if="error" tone="danger" size="sm" role="alert">{{ error }}</UiMessage>
    <AgentFormPanel
      v-if="preset.form"
      :source="preset.form"
      :project-id="projectId"
      :readonly="busy"
      @submit="onSubmit"
    />
  </UiDialog>
</template>

<style scoped>
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-3);
  margin-bottom: var(--sp-4);
}
.copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.copy strong {
  font-size: var(--fs-sm);
}
.copy span {
  color: var(--muted);
  font-size: var(--fs-xs);
}
</style>
