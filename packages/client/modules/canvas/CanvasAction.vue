<script setup lang="ts">
import {
  computed,
  inject,
  onBeforeUnmount,
  provide,
  ref,
  useId,
  watchPostEffect,
  watch,
} from "vue";
import type { CanvasBlock, CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import { useCommandScope } from "../ui/commands/index.ts";
import CanvasExecution from "./CanvasExecution.vue";
import CanvasWorktree from "./CanvasWorktree.vue";
import CanvasQuestion from "./CanvasQuestion.vue";
import CanvasRunControls from "./CanvasRunControls.vue";
import { UiButton } from "../ui/UiButton/index.ts";
import { createForm, formKey } from "../agent-widgets/form/index.ts";
import { registeredWidgets } from "../widget-runtime/index.ts";
import {
  WorkflowAgents,
  startWorkflowRun,
  statusLabel,
  useWorkflowRunLive,
} from "../workflows/index.ts";
import { runCanvasAgent } from "./agent.ts";
import { canvasRequest, focusBlock } from "./api.ts";
import { canvasScopeKey } from "./scope.ts";

const props = defineProps<{
  block: Extract<CanvasBlock, { type: "workflow" | "agent" }>;
  doc: CanvasDocument;
  projectId: string;
  execute: (id: string, args: unknown) => Promise<unknown>;
}>();
const action = ref<HTMLFormElement>();
watchPostEffect(() => {
  const target = focusBlock.value;
  if (
    action.value &&
    target?.project === props.projectId &&
    target.id === props.doc.id &&
    target.blockId === props.block.id
  ) {
    const node = action.value;
    requestAnimationFrame(() => {
      if (node.isConnected && focusBlock.value === target) {
        node.focus({ preventScroll: true });
        node.scrollIntoView({ block: current.value?.canvas?.exclusive ? "start" : "center" });
        focusBlock.value = undefined;
      }
    });
  }
});
const widgets = registeredWidgets();
const form = createForm();
provide(formKey, form);
const pending = ref(false);
const failure = ref("");
const runId = ref("");
watch(
  () => props.doc.runs?.[props.block.id],
  (id) => {
    runId.value = typeof id === "string" ? id : "";
  },
  { immediate: true },
);
const { run: live, error, refresh } = useWorkflowRunLive(runId);
const current = computed(() => (live.value?.id === runId.value ? live.value : null));
const busy = computed(
  () =>
    pending.value ||
    !!current.value?.taskWorktree ||
    (!!runId.value &&
      ((!current.value && !error.value) ||
        ["queued", "running", "paused", "needs-user"].includes(current.value?.status ?? ""))),
);
const { scope } = useCommandScope("canvas-action:" + useId(), () => ({
  surface: "canvas",
  projectId: props.projectId,
  canvasId: props.doc.id,
  blockId: props.block.id,
}));
const controller = new AbortController();
const notice = ref("");
const command = props.block.type === "agent" ? "ide.canvas.agent.run" : "ide.canvas.workflow.run";
const destination = computed(() => {
  const b = props.block;
  return b.type === "workflow"
    ? "Workflow · " + b.workflowId
    : "chat" in b.executor
      ? "Чат · " + b.executor.chat
      : "Роль · " + b.executor.role;
});
let active = true;
const canvasScope = inject(canvasScopeKey, null);
const unregisterAction = canvasScope?.registerAction(props.block.id, () =>
  scope.executeCommand(command),
);
const unregisterScope = canvasScope?.registerChildScope(scope, {
  blockId: () => props.block.id,
  runId: () => runId.value || undefined,
});
onBeforeUnmount(() => {
  active = false;
  unregisterAction?.();
  unregisterScope?.();
  controller.abort();
});
scope.registerCommand({
  id: command,
  title:
    props.block.type === "agent" ? "Отправить форму агенту · " + props.block.id : props.block.label,
  description:
    props.block.type === "workflow"
      ? "Запустить " + destination.value + " с данными формы Canvas."
      : "Отправить форму исполнителю Canvas и записать его ответ в " + props.block.target + ".",
  run: async () => {
    if (current.value?.canvas?.templateId || busy.value || props.doc.archived || !form.validate())
      return;
    pending.value = true;
    failure.value = "";
    try {
      const block = props.block;
      const input = { ...block.input, ...form.values() };
      // The workflow reads data on the server: save values still waiting in usePersist first.
      await canvasScope?.flush();
      const latest = await canvasRequest(props.projectId, props.doc.id);
      if (
        !active ||
        latest.archived ||
        JSON.stringify(latest.blocks.find((item) => item.id === block.id)) !== JSON.stringify(block)
      )
        throw new Error("Действие изменилось. Проверьте форму.");
      if (block.type === "agent") {
        return await runCanvasAgent({
          projectId: props.projectId,
          doc: latest,
          action: block,
          input,
          execute: props.execute,
          signal: controller.signal,
          notify: (message) => {
            notice.value = message;
          },
        });
      }
      const started = await startWorkflowRun({
        projectId: props.projectId,
        workflowId: block.workflowId,
        canvas: {
          id: latest.id,
          blockId: block.id,
          baseRevision: latest.revision,
          ...(block.showAsk ? { newTask: true } : {}),
        },
        ...(block.fields?.length || block.input ? { input } : {}),
      });
      if (active && started.canvas?.id && started.canvas.id !== latest.id) {
        await props.execute("ide.canvas.open", { canvasId: started.canvas.id, blockId: block.id });
      } else if (active) runId.value = started.id;
      return started;
    } finally {
      pending.value = false;
      notice.value = "";
    }
  },
});
async function submit() {
  try {
    await scope.executeCommand(command);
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
  <form class="launch" ref="action" tabindex="-1" @submit.prevent="submit">
    <UiButton
      v-if="current?.canvas?.templateId"
      size="sm"
      data-command="ide.canvas.open"
      @click="
        execute('ide.canvas.open', { canvasId: current.canvas.templateId, blockId: block.id })
      "
      >Новая задача</UiButton
    >
    <fieldset v-else :disabled="doc.archived || busy">
      <component
        v-for="field in block.fields"
        :key="field.name"
        :is="widgets.Field"
        v-bind="field"
      />
      <UiButton
        type="submit"
        appearance="solid"
        :data-command="command"
        :disabled="doc.archived || busy"
        :title="destination"
        :busy="pending"
        >{{ block.label }}</UiButton
      >
    </fieldset>
    <UiButton
      v-if="block.type === 'workflow' && runId && block.showRun"
      size="sm"
      appearance="quiet"
      data-command="ide.workflow.run.open"
      @click="openRun"
      >{{ block.workflowId }} · {{ current ? statusLabel(current.status) : "загрузка" }}</UiButton
    >
  </form>
  <CanvasQuestion
    v-if="block.type === 'workflow' && block.showAsk && current?.pending && !doc.archived"
    :key="current.id + ':' + current.pending.stepId + ':' + current.pending.createdAt"
    :run="current"
    :question="current.pending"
    :project-id="projectId"
    @refresh="refresh"
  />
  <CanvasRunControls
    v-if="block.type === 'workflow' && current"
    :run="current"
    :project-id="projectId"
    :archived="doc.archived"
    @run-change="(next) => (runId = next.id)"
    @refresh="refresh"
  />
  <CanvasWorktree
    v-if="current?.taskWorktree && current.endedAt && !doc.archived"
    :key="current.id"
    :run="current"
    :copy="current.taskWorktree"
    @refresh="refresh"
  />
  <CanvasExecution
    v-if="current?.canvas?.exclusive"
    :key="current.id"
    :run="current"
    :doc="doc"
    :execute="execute"
  />
  <WorkflowAgents v-if="block.type === 'workflow' && current?.steps?.length" :run="current" />
  <p v-if="current?.taskResolution" role="status">
    {{ current.taskResolution === "merge" ? "Изменения приняты" : "Изменения отклонены" }}
  </p>
  <p v-if="notice" role="status">{{ notice }}</p>
  <p v-if="failure || error || current?.error" role="alert">
    {{ failure || error || current?.error }}
  </p>
  <pre
    v-if="
      block.type === 'workflow' &&
      block.showResult &&
      current?.status === 'done' &&
      current.output !== undefined
    "
    >{{
      typeof current.output === "string" ? current.output : JSON.stringify(current.output, null, 2)
    }}</pre>
</template>
<style scoped>
.launch,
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
.launch:has([data-command="ide.canvas.open"]) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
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
