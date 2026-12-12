<script setup lang="ts">
import { computed, onBeforeUnmount, provide, ref, useId } from "vue";
import type { CanvasBlock, CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import { useCommandScope } from "../../common/utilities/commands.ts";
import UiButton from "../../common/ui/UiButton.vue";
import { createForm, formKey } from "../agent-widgets/form/index.ts";
import { registeredWidgets } from "../widget-runtime/index.ts";
import { startWorkflowRun, statusLabel, useWorkflowRunLive } from "../workflows/index.ts";
import { canvasRequest } from "./api.ts";

const props = defineProps<{
  block: Extract<CanvasBlock, { type: "workflow" }>;
  doc: CanvasDocument;
  projectId: string;
  execute: (id: string, args: unknown) => Promise<unknown>;
}>();
const widgets = registeredWidgets();
const form = createForm();
provide(formKey, form);
const pending = ref(false);
const failure = ref("");
const runId = ref("");
const { run: live, error } = useWorkflowRunLive(runId);
const current = computed(() => (live.value?.id === runId.value ? live.value : null));
const busy = computed(
  () =>
    pending.value ||
    (!!runId.value &&
      (!current.value || ["queued", "running", "needs-user"].includes(current.value.status))),
);
const { scope } = useCommandScope("canvas-action:" + useId(), () => ({
  surface: "canvas",
  projectId: props.projectId,
  canvasId: props.doc.id,
  blockId: props.block.id,
}));
let active = true;
onBeforeUnmount(() => {
  active = false;
});
scope.registerCommand({
  id: "ide.canvas.workflow.run",
  title: props.block.label,
  description: "Запустить " + props.block.workflowId + " с текущими значениями формы Canvas.",
  run: async () => {
    if (busy.value || props.doc.archived || !form.validate()) return;
    pending.value = true;
    failure.value = "";
    try {
      const block = props.block;
      const input = { ...block.input, ...form.values() };
      const latest = await canvasRequest(props.projectId, props.doc.id);
      if (
        !active ||
        latest.archived ||
        JSON.stringify(latest.blocks.find((item) => item.id === block.id)) !== JSON.stringify(block)
      )
        throw new Error("Действие изменилось. Проверьте форму.");
      const started = await startWorkflowRun({
        projectId: props.projectId,
        workflowId: block.workflowId,
        ...(block.fields?.length || block.input ? { input } : {}),
      });
      if (active) runId.value = started.id;
      return started;
    } finally {
      pending.value = false;
    }
  },
});
async function submit() {
  try {
    await scope.executeCommand("ide.canvas.workflow.run");
  } catch (cause) {
    failure.value = cause instanceof Error ? cause.message : String(cause);
  }
}
async function openRun() {
  try {
    await props.execute("ide.workflow.run.open", { runId: runId.value });
  } catch (cause) {
    failure.value = String(cause);
  }
}
</script>
<template>
  <form @submit.prevent="submit">
    <fieldset :disabled="doc.archived || busy">
      <component
        v-for="field in block.fields"
        :key="field.name"
        :is="widgets.Field"
        v-bind="field"
      />
      <UiButton
        type="submit"
        appearance="solid"
        data-command="ide.canvas.workflow.run"
        :disabled="doc.archived || busy"
        :title="'Workflow · ' + block.workflowId"
        >{{ block.label }}</UiButton
      >
    </fieldset>
    <UiButton
      v-if="runId && block.showRun"
      size="sm"
      appearance="quiet"
      data-command="ide.workflow.run.open"
      @click="openRun"
      >{{ block.workflowId }} · {{ current ? statusLabel(current.status) : "загрузка" }}</UiButton
    >
    <p v-if="failure || error || current?.error" role="alert">
      {{ failure || error || current?.error }}
    </p>
    <pre v-if="block.showResult && current?.status === 'done' && current.output !== undefined">{{
      typeof current.output === "string" ? current.output : JSON.stringify(current.output, null, 2)
    }}</pre>
  </form>
</template>
<style scoped>
form,
fieldset {
  display: grid;
  gap: var(--sp-3);
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  min-width: 0;
  border: 0;
  margin: 0;
  padding: 0;
}
button {
  justify-self: start;
  max-width: 100%;
  white-space: normal;
  height: auto;
}
p,
pre {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
