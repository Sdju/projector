<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, useId, watch } from "vue";
import type {
  WorkflowRun,
  WorkflowStepRecord,
} from "@ai-projector/core/modules/workflows/index.ts";
import type { CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import { AgentMarkdown } from "../chat/index.ts";
import { ProjectorIcon } from "../ui/icons/index.ts";
import { UiBadge } from "../ui/UiBadge/index.ts";
import { UiButton } from "../ui/UiButton/index.ts";
import { UiDisclosureSummary } from "../ui/UiDisclosureSummary/index.ts";
import {
  WorkflowGraph,
  runStatusTone,
  statusLabel,
  workflowBadgeTone,
} from "../workflows/index.ts";
import { commandArgs, useCommandScope } from "../ui/commands/index.ts";
import { canvasScopeKey } from "./scope.ts";

const props = defineProps<{
  run: WorkflowRun;
  doc: CanvasDocument;
  execute: (id: string, args: unknown) => Promise<unknown>;
}>();
const selected = ref("");
const showAskNodes = ref(false);
const answers = computed(() =>
  props.run.steps.filter(
    (s) => s.kind === "ask" && s.id !== props.run.pending?.stepId && s.output !== undefined,
  ),
);
const hiddenIds = computed(() => new Set(showAskNodes.value ? [] : answers.value.map((s) => s.id)));
const visibleCount = computed(() => props.run.steps.length - hiddenIds.value.size);
watch(hiddenIds, (ids) => {
  if (ids.has(selected.value)) selected.value = "";
});
const { scope } = useCommandScope("canvas-step:" + useId(), () => ({
  surface: "canvas",
  canvasId: props.doc.id,
  runId: props.run.id,
  projectId: props.run.projectId ?? null,
}));
const unregister = inject(canvasScopeKey, null)?.registerChildScope(scope, {
  blockId: () => props.run.canvas?.blockId,
  runId: () => props.run.id,
});
onBeforeUnmount(() => unregister?.());
scope.registerCommand({
  id: "ide.canvas.workflow.step",
  title: "Показать шаг задачи",
  description: "Показать результат выбранного узла графа Canvas по stepId.",
  arguments: { stepId: "ID шага текущего запуска" },
  run(args) {
    const { stepId } = commandArgs(args);
    if (typeof stepId !== "string" || !props.run.steps.some((s) => s.id === stepId))
      throw new Error("Шаг не найден");
    if (answers.value.some((s) => s.id === stepId)) showAskNodes.value = true;
    selected.value = stepId;
  },
});
scope.registerCommand({
  id: "ide.canvas.workflow.toggleAskNodes",
  title: "Показать или скрыть ответы на графе",
  description:
    "Переключает отображение завершённых вопросов и подтверждений на схеме выполнения задачи.",
  run() {
    showAskNodes.value = !showAskNodes.value;
  },
});
const active = computed(
  () => props.run.pending?.stepId ?? props.run.steps.findLast((s) => s.status === "running")?.id,
);
const step = computed(
  () =>
    props.run.steps.find((s) => s.id === (selected.value || active.value)) ??
    props.run.steps.findLast((s) => !hiddenIds.value.has(s.id)),
);
function field(value: unknown, key: string) {
  const item =
    value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
  return typeof item === "string" ? item : "";
}
const outcome = computed(() => {
  const { status, output } = props.run;
  if (status !== "done") return statusLabel(status);
  if (output && typeof output === "object") {
    if ("approved" in output && output.approved === false) return "Черновик";
    if ("demo" in output && output.demo) return "Проба завершена";
    if ("approved" in output && output.approved === true) return "Результат принят";
  }
  return statusLabel(status);
});
const outcomeTone = computed(() => {
  const { status, output } = props.run;
  if (status === "done" && output && typeof output === "object" && "approved" in output) {
    return output.approved === false ? "warning" : "success";
  }
  return workflowBadgeTone(runStatusTone(status));
});
function result(s: WorkflowStepRecord) {
  return (
    s.error ||
    field(s.output, "result") ||
    (typeof s.output === "string" ? s.output : JSON.stringify(s.output, null, 2))
  );
}
function isMarkdownResult(s: WorkflowStepRecord) {
  return !s.error && (Boolean(field(s.output, "result")) || typeof s.output === "string");
}
function answerLabel(s: WorkflowStepRecord) {
  const options = (s.input as { options?: unknown } | undefined)?.options;
  if (Array.isArray(options)) {
    const option = options.find((o) => field(o, "id") === s.output);
    if (option) return field(option, "label");
  }
  if (s.output === "yes" || s.output === true) return "Разрешено";
  if (s.output === "no" || s.output === false) return "Отклонено";
  return result(s);
}
function answerTone(s: WorkflowStepRecord): "success" | "danger" | "info" | "neutral" {
  if (s.output === "yes" || s.output === true) return "success";
  if (s.output === "no" || s.output === false) return "danger";
  return "info";
}
function promptParts(s: WorkflowStepRecord) {
  const raw = (field(s.input, "prompt") || s.label).trim();
  const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length <= 1) return { title: raw, detail: "" };
  return { title: lines[0]!, detail: lines.slice(1).join("\n") };
}
const events = computed(() => {
  const history = props.doc.blocks.find((b) => b.id === "history");
  const steps = props.run.steps;
  return steps.flatMap((s, index) => {
    if (s.kind === "ask") return [];
    const demo =
      history?.type === "steps" && s.output === true
        ? history.items.find((item) => item.title === s.label)?.text
        : undefined;
    const text =
      demo || field(s.output, "result") || (typeof s.output === "string" ? s.output : "");
    if (!text || !/^FIX:\s*\S/i.test(text.trim())) return [];
    const next = steps.find(
      (item, i) =>
        i > index && item.kind === s.kind && item.status !== "skipped" && item.branch === s.branch,
    );
    return [{ id: s.id, next: next?.id, label: s.label + (next ? " → " + next.label : ""), text }];
  });
});
</script>
<template>
  <section class="execution" aria-label="Ход задачи">
    <header class="execution-head">
      <div class="execution-title">
        <ProjectorIcon name="workflow" aria-hidden="true" />
        <strong>{{ run.pending ? "Ход задачи" : outcome }}</strong>
        <UiBadge v-if="!run.pending" :tone="outcomeTone" mono>{{ visibleCount }} шагов</UiBadge>
        <UiBadge v-else tone="warning">ждёт ответа</UiBadge>
      </div>
      <div class="execution-actions">
        <UiButton
          v-if="answers.length"
          size="sm"
          appearance="quiet"
          :active="showAskNodes"
          data-command="ide.canvas.workflow.toggleAskNodes"
          :title="
            showAskNodes
              ? 'Скрыть завершённые подтверждения со схемы'
              : 'Показать завершённые подтверждения на схеме'
          "
          @click="scope.executeCommand('ide.canvas.workflow.toggleAskNodes')"
        >
          <ProjectorIcon :name="showAskNodes ? 'eye-off' : 'eye'" aria-hidden="true" />
          {{ showAskNodes ? "Скрыть ответы" : `Ответы (${answers.length})` }}
        </UiButton>
        <UiButton
          v-if="run.resumedFromRunId"
          size="sm"
          data-command="ide.workflow.run.open"
          @click="execute('ide.workflow.run.open', { runId: run.resumedFromRunId })"
        >
          <ProjectorIcon name="history" aria-hidden="true" />
          Предыдущий запуск
        </UiButton>
      </div>
    </header>

    <WorkflowGraph
      v-if="visibleCount"
      :steps="run.steps"
      :hidden-ids="hiddenIds"
      :selected-step-id="step?.id"
      @select="(stepId) => scope.executeCommand('ide.canvas.workflow.step', { stepId })"
    />

    <div
      v-if="step?.kind === 'ask' && selected && step.id !== run.pending?.stepId"
      class="decision is-step"
    >
      <div class="decision-head">
        <ProjectorIcon name="message-circle-question" aria-hidden="true" />
        <b>{{ step.label }}</b>
      </div>
      <pre class="decision-pre">{{ field(step.input, "prompt") || step.label }}</pre>
      <div class="decision-answer">
        <UiBadge :tone="answerTone(step)">{{ answerLabel(step) }}</UiBadge>
      </div>
    </div>

    <div
      v-else-if="
        step &&
        step.kind !== 'ask' &&
        result(step) &&
        !events.some((event) => event.id === step?.id)
      "
      class="decision is-step"
      :class="{ 'is-error': !!step.error }"
    >
      <div class="decision-head">
        <ProjectorIcon :name="step.error ? 'circle-alert' : 'sparkles'" aria-hidden="true" />
        <b>{{ step.label }}</b>
      </div>
      <div v-if="isMarkdownResult(step)" class="decision-md md-article">
        <AgentMarkdown :text="result(step)" />
      </div>
      <pre v-else class="decision-pre">{{ result(step) }}</pre>
    </div>

    <div v-for="event in events" :key="event.id" class="decision is-fix">
      <div class="decision-head">
        <ProjectorIcon name="corner-down-right" aria-hidden="true" />
        <UiButton
          v-if="event.next"
          size="sm"
          appearance="quiet"
          class="decision-jump"
          data-command="ide.canvas.workflow.step"
          @click="scope.executeCommand('ide.canvas.workflow.step', { stepId: event.next })"
          >{{ event.label }}</UiButton
        >
        <b v-else>{{ event.label }}</b>
      </div>
      <div class="decision-md md-article">
        <AgentMarkdown :text="event.text" />
      </div>
    </div>

    <details v-if="answers.length" class="answers-details">
      <UiDisclosureSummary variant="padded" class="answers-summary">
        <ProjectorIcon name="chevron-right" class="disclosure-arrow" aria-hidden="true" />
        <span>История ответов</span>
        <UiBadge mono>{{ answers.length }}</UiBadge>
      </UiDisclosureSummary>
      <div class="history">
        <div v-for="item in answers" :key="item.id" class="history-item">
          <div class="history-head">
            <span class="history-title">{{ promptParts(item).title }}</span>
            <UiBadge :tone="answerTone(item)">{{ answerLabel(item) }}</UiBadge>
          </div>
          <pre v-if="promptParts(item).detail" class="history-detail">{{
            promptParts(item).detail
          }}</pre>
        </div>
      </div>
    </details>
  </section>
</template>
<style scoped>
.execution {
  display: grid;
  gap: var(--sp-3);
  grid-template-columns: minmax(0, 1fr);
  padding: var(--sp-4);
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--theme-inset-background, var(--bg-2));
  overflow-wrap: anywhere;
}
.execution-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.execution-title,
.execution-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.execution-title svg {
  width: 16px;
  height: 16px;
  color: var(--accent);
  flex-shrink: 0;
}
.execution-title strong {
  color: var(--text);
  font-size: var(--fs-md);
  font-weight: 600;
}
.execution-head :deep(.btn svg) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}
.decision {
  display: grid;
  gap: var(--sp-2);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-inline-start: 2px solid var(--accent);
  border-radius: var(--r-md);
  background: var(--theme-inset-background, var(--bg-sunken));
}
.decision.is-fix {
  border-inline-start-color: var(--warn);
}
.decision.is-error {
  border-inline-start-color: var(--err);
}
.decision-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  min-width: 0;
}
.decision-head svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--muted);
}
.decision.is-fix .decision-head svg {
  color: var(--warn);
}
.decision.is-error .decision-head svg {
  color: var(--err);
}
.decision-head b {
  color: var(--text);
  font-size: var(--fs-xs);
  font-weight: 600;
}
.decision-jump {
  padding: 2px var(--sp-2);
  margin-inline-start: calc(var(--sp-1) * -1);
  min-height: 0;
  height: auto;
  max-width: 100%;
  white-space: normal;
  text-align: start;
  color: var(--text);
  font-weight: 600;
}
.decision-md {
  max-height: 18rem;
  overflow: auto;
  color: var(--text-2);
  font-size: var(--fs-xs);
  line-height: 1.55;
}
.decision-pre {
  margin: 0;
  max-height: 14rem;
  overflow: auto;
  white-space: pre-wrap;
  font: var(--fs-xs) / 1.5 var(--mono);
  color: var(--muted);
}
.decision-answer {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-1);
}
.answers-details {
  border-top: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
  padding-top: var(--sp-2);
}
.answers-summary {
  color: var(--muted);
  font-size: var(--fs-xs);
  font-weight: 500;
}
.disclosure-arrow {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  transition: transform var(--t-fast);
}
.answers-details[open] .disclosure-arrow {
  transform: rotate(90deg);
}
.history {
  display: grid;
  gap: var(--sp-2);
  padding-top: var(--sp-2);
  max-height: 22rem;
  overflow: auto;
}
.history-item {
  display: grid;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--theme-inset-background, var(--bg-sunken));
}
.history-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.history-title {
  color: var(--text);
  font-size: var(--fs-xs);
  font-weight: 600;
}
.history-detail {
  margin: 0;
  padding: var(--sp-2);
  border: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
  border-radius: var(--r-sm);
  background: var(--theme-raised-background, var(--bg-2));
  color: var(--muted);
  max-height: 7rem;
  overflow: auto;
  white-space: pre-wrap;
  font: var(--fs-2xs) / 1.5 var(--mono);
}
@media (max-width: 560px) {
  .execution {
    padding: var(--sp-3);
  }
}
</style>
