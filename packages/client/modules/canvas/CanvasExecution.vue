<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, useId } from "vue";
import type {
  WorkflowRun,
  WorkflowStepRecord,
} from "@ai-projector/core/modules/workflows/index.ts";
import type { CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import { WorkflowGraph, statusLabel } from "../workflows/index.ts";
import { UiButton } from "../ui/UiButton/index.ts";
import { commandArgs, useCommandScope } from "../ui/commands/index.ts";
import { canvasScopeKey } from "./scope.ts";
const props = defineProps<{
  run: WorkflowRun;
  doc: CanvasDocument;
  execute: (id: string, args: unknown) => Promise<unknown>;
}>();
const selected = ref("");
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
    selected.value = stepId;
  },
});
const active = computed(
  () => props.run.pending?.stepId ?? props.run.steps.findLast((s) => s.status === "running")?.id,
);
const step = computed(
  () =>
    props.run.steps.find((s) => s.id === (selected.value || active.value)) ??
    props.run.steps.at(-1),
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
const route = computed(() => {
  const block = props.doc.blocks.find((b) => b.id === "route");
  return block?.type === "text" ? block.text : "";
});
function result(s: WorkflowStepRecord) {
  return (
    s.error ||
    field(s.output, "result") ||
    (typeof s.output === "string" ? s.output : JSON.stringify(s.output, null, 2))
  );
}
const events = computed(() => {
  const history = props.doc.blocks.find((b) => b.id === "history");
  const steps = props.run.steps;
  return steps.flatMap((s, index) => {
    if (s.kind === "ask")
      return [
        {
          id: s.id,
          next: undefined,
          label: field(s.input, "prompt") || s.label,
          text:
            result(s) ?? (s.id === props.run.pending?.stepId ? "Ожидание ответа" : "Без ответа"),
        },
      ];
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
    <strong>{{ outcome }}</strong>
    <span v-if="route">{{ route }}</span>
    <UiButton
      v-if="run.resumedFromRunId"
      size="sm"
      data-command="ide.workflow.run.open"
      @click="execute('ide.workflow.run.open', { runId: run.resumedFromRunId })"
      >Предыдущий запуск</UiButton
    >
    <WorkflowGraph
      v-if="run.steps.length"
      :steps="run.steps"
      :selected-step-id="step?.id"
      @select="(stepId) => scope.executeCommand('ide.canvas.workflow.step', { stepId })"
    />
    <div v-if="step">
      <b>{{ step.label }}</b>
      <pre v-if="result(step)">{{ result(step) }}</pre>
    </div>
    <div v-for="event in events" :key="event.id" class="decision">
      <UiButton
        v-if="event.next"
        size="sm"
        appearance="quiet"
        data-command="ide.canvas.workflow.step"
        @click="scope.executeCommand('ide.canvas.workflow.step', { stepId: event.next })"
        >{{ event.label }}</UiButton
      >
      <b v-else>{{ event.label }}</b>
      <pre>{{ event.text }}</pre>
    </div>
  </section>
</template>
<style scoped>
.execution {
  display: grid;
  gap: var(--sp-2);
  grid-template-columns: minmax(0, 1fr);
  overflow-wrap: anywhere;
}
.execution > span {
  color: var(--accent);
}
.decision {
  padding-inline-start: var(--sp-3);
  border-inline-start: 2px solid var(--accent);
}
.decision button {
  height: auto;
  max-width: 100%;
  white-space: normal;
  text-align: start;
}
pre {
  margin: 0;
  max-height: 14rem;
  overflow: auto;
  white-space: pre-wrap;
  font: inherit;
  color: var(--muted);
}
</style>
