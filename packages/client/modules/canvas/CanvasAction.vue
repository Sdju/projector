<script setup lang="ts">
import { UiInline } from "../ui/UiInline/index.ts";
import { UiCard } from "../ui/UiCard/index.ts";
import { UiMessage } from "../ui/UiMessage/index.ts";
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
import { ProjectorIcon } from "../ui/icons/index.ts";
import { UiBadge } from "../ui/UiBadge/index.ts";
import { UiButton } from "../ui/UiButton/index.ts";
import { AgentMarkdown } from "../chat/index.ts";
import CanvasExecution from "./CanvasExecution.vue";
import CanvasWorktree from "./CanvasWorktree.vue";
import CanvasQuestion from "./CanvasQuestion.vue";
import CanvasRunControls from "./CanvasRunControls.vue";
import { createForm, formKey, richFieldKey } from "../agent-widgets/form/index.ts";
import { registeredWidgets, widgetProjectKey } from "../widget-runtime/index.ts";
import {
  WorkflowAgents,
  runStatusTone,
  startWorkflowRun,
  statusLabel,
  useWorkflowRunLive,
  workflowBadgeTone,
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
provide(richFieldKey, true);
if (!inject(widgetProjectKey, undefined)) {
  provide(
    widgetProjectKey,
    computed(() => props.projectId),
  );
}
const preparing = ref(false);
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
const isTaskInstance = computed(() => Boolean(current.value?.canvas?.templateId));
const runBadgeTone = computed(() =>
  current.value ? workflowBadgeTone(runStatusTone(current.value.status)) : "neutral",
);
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
    if (current.value?.canvas?.templateId || busy.value || preparing.value || props.doc.archived)
      return;
    preparing.value = true;
    let ready = false;
    try {
      ready = await form.beforeSubmit();
    } finally {
      preparing.value = false;
    }
    if (!active || !ready || !form.validate()) return;
    pending.value = true;
    failure.value = "";
    try {
      const block = props.block;
      const input = { ...block.input, ...form.values() };
      const parts = form.parts();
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
          ...(parts.length ? { parts } : {}),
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
        ...(parts.length ? { parts } : {}),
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
  <div class="canvas-action">
    <div :class="isTaskInstance ? 'task-toolbar' : 'launch'">
      <form
        class="launch"
        :class="{ 'is-form-card': !isTaskInstance && !!block.fields?.length }"
        ref="action"
        tabindex="-1"
        @submit.prevent="submit"
      >
        <fieldset v-if="!isTaskInstance && block.fields?.length" :disabled="doc.archived || busy">
          <component
            v-for="field in block.fields"
            :key="field.name"
            :is="widgets.Field"
            v-bind="field"
            :disabled="doc.archived || busy"
          />
        </fieldset>
        <UiInline wrap>
          <UiButton
            v-if="!isTaskInstance"
            type="submit"
            appearance="solid"
            :data-command="command"
            :disabled="doc.archived || busy || preparing"
            :title="destination"
            :busy="pending || preparing"
          >
            <ProjectorIcon name="play" aria-hidden="true" />
            {{ block.label }}
          </UiButton>
          <UiButton
            v-if="block.type === 'workflow' && runId && block.showRun"
            size="sm"
            appearance="quiet"
            class="run-link"
            data-command="ide.workflow.run.open"
            @click="openRun"
          >
            <ProjectorIcon name="workflow" aria-hidden="true" />
            <span class="run-link-id">{{ block.workflowId }}</span>
            <UiBadge :tone="runBadgeTone">{{
              current ? statusLabel(current.status) : "загрузка"
            }}</UiBadge>
          </UiButton>
          <UiButton
            size="sm"
            v-if="current?.canvas?.templateId"
            data-command="ide.canvas.open"
            @click="
              execute('ide.canvas.open', {
                canvasId: current.canvas.templateId,
                blockId: block.id,
              })
            "
          >
            <ProjectorIcon name="plus" aria-hidden="true" />
            Новая задача
          </UiButton>
        </UiInline>
      </form>
      <CanvasRunControls
        v-if="block.type === 'workflow' && current"
        :run="current"
        :project-id="projectId"
        :archived="doc.archived"
        :embedded="isTaskInstance"
        @run-change="(next) => (runId = next.id)"
        @refresh="refresh"
      />
    </div>
    <CanvasQuestion
      v-if="block.type === 'workflow' && block.showAsk && current?.pending && !doc.archived"
      :key="current.id + ':' + current.pending.stepId + ':' + current.pending.createdAt"
      :run="current"
      :question="current.pending"
      :project-id="projectId"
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

    <div
      v-if="current?.taskResolution"
      class="canvas-notice"
      :class="current.taskResolution === 'merge' ? 'is-success' : 'is-neutral'"
      role="status"
    >
      <ProjectorIcon
        :name="current.taskResolution === 'merge' ? 'circle-check' : 'circle-slash'"
        aria-hidden="true"
      />
      <span>{{
        current.taskResolution === "merge" ? "Изменения приняты" : "Изменения отклонены"
      }}</span>
    </div>

    <div v-if="notice" class="canvas-notice is-neutral" role="status">
      <ProjectorIcon name="info" aria-hidden="true" />
      <span>{{ notice }}</span>
    </div>

    <UiMessage
      v-if="failure || error || current?.error"
      role="alert"
      tone="danger"
      size="xs"
      flush
      wrap
      >{{ failure || error || current?.error }}</UiMessage
    >
    <UiCard
      v-if="
        block.type === 'workflow' &&
        block.showResult &&
        current?.status === 'done' &&
        current.output !== undefined
      "
      class="canvas-output"
    >
      <div v-if="typeof current.output === 'string'" class="md-article">
        <AgentMarkdown :text="current.output" />
      </div>
      <pre v-else class="canvas-output-pre">{{ JSON.stringify(current.output, null, 2) }}</pre>
    </UiCard>
  </div>
</template>
<style scoped>
.canvas-action {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-3);
  min-width: 0;
}
.task-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2) var(--sp-3);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--theme-inset-background, var(--bg-2));
}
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
.launch.is-form-card {
  padding: var(--sp-4);
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--theme-inset-background, var(--bg-2));
}
.launch :deep(svg) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}
.run-link {
  padding-inline: var(--sp-2);
  color: var(--text-2);
}
.run-link-id {
  font-family: var(--mono);
  font-size: var(--fs-xs);
}
button {
  justify-self: start;
  max-width: 100%;
  white-space: normal;
}
.canvas-notice {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--theme-inset-background, var(--bg-2));
  color: var(--text-2);
  font-size: var(--fs-xs);
  line-height: var(--lh);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.canvas-notice svg {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--muted);
}
.canvas-notice.is-success {
  border-color: color-mix(in srgb, var(--run) 45%, var(--line));
  background: color-mix(in srgb, var(--run) 7%, var(--theme-inset-background, var(--bg-2)));
  color: var(--run);
}
.canvas-notice.is-success svg {
  color: var(--run);
}
.canvas-output {
  min-width: 0;
}
.canvas-output-pre {
  margin: 0;
  color: var(--text-2);
  font: var(--fs-xs) / 1.5 var(--mono);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
