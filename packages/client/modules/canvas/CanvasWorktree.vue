<script setup lang="ts">
import CanvasQuestion from "./CanvasQuestion.vue";
import { computed, watch, onMounted, ref, useId } from "vue";
import {
  isWorkflowRunFinished,
  type WorkflowRun,
} from "@ai-projector/core/modules/workflows/index.ts";
import { confirmDialog } from "../../common/utilities/dialog.ts";
import { useCommandScope } from "../ui/commands/index.ts";
import { ProjectorIcon } from "../ui/icons/index.ts";
import { UiButton } from "../ui/UiButton/index.ts";
import { canvasRunAction, fetchWorkflowRuns, useWorkflowRunLive } from "../workflows/index.ts";

const props = defineProps<{ run: WorkflowRun; copy: NonNullable<WorkflowRun["taskWorktree"]> }>();
const emit = defineEmits<{ refresh: [] }>();
const diff = ref("");
const note = ref("");
const pending = ref(false);
const mergeId = ref("");
const busy = computed(() => pending.value || !!mergeId.value);
const { run: merge, refresh, error } = useWorkflowRunLive(mergeId);
watch(merge, (run) => {
  if (!run || !isWorkflowRunFinished(run.status)) return;
  note.value = run.error ?? (run.output as { message?: string })?.message ?? "";
  mergeId.value = "";
  emit("refresh");
});
onMounted(async () => {
  if (!props.run.projectId) return;
  try {
    const [active] = await fetchWorkflowRuns({
      projectId: props.run.projectId,
      activeMerge: props.copy.id,
    });
    if (active && !busy.value) mergeId.value = active.id;
  } catch (error) {
    note.value = error instanceof Error ? error.message : String(error);
  }
});
const { scope, run: execute } = useCommandScope("canvas-copy:" + useId(), () => ({
  surface: "canvas",
  runId: props.run.id,
  worktreeId: props.copy.id,
}));
const actions = [
  {
    action: "diff",
    title: "Показать diff",
    icon: "file-diff",
    appearance: "outline" as const,
    tone: "neutral" as const,
    description: "Посмотреть изменения всех этапов задачи с момента создания копии.",
  },
  {
    action: "merge",
    title: "Принять изменения",
    icon: "git-merge",
    appearance: "solid" as const,
    tone: "neutral" as const,
    description: "Закоммитить изменения копии и влить их в исходную ветку проекта.",
  },
  {
    action: "discard",
    title: "Отклонить изменения",
    icon: "trash-2",
    appearance: "outline" as const,
    tone: "danger" as const,
    description:
      "Удалить ветку и рабочую копию задачи со всеми файлами без возможности восстановления.",
  },
] as const;
const prefix = "ide.canvas.worktree.";
for (const { action, title, description } of actions) {
  scope.registerCommand({
    id: prefix + action,
    title,
    description,
    enabled: () => !busy.value,
    run: async () => {
      if (busy.value) return;
      pending.value = true;
      note.value = "";
      diff.value = "";
      try {
        if (
          action !== "diff" &&
          !(await confirmDialog({
            title: title + "?",
            message: description,
            items: [props.copy.branch],
            confirmLabel: title,
            tone: action === "discard" ? "danger" : "neutral",
          }))
        )
          return;
        const result = await canvasRunAction(props.run, { action, worktreeId: props.copy.id });
        if (result.runId) {
          mergeId.value = result.runId;
          return;
        }
        if (action === "diff")
          diff.value =
            [
              result.files?.join("\n"),
              result.patch,
              result.truncated ? "Показана часть изменений" : "",
            ]
              .filter(Boolean)
              .join("\n") || "Нет видимых изменений";
        note.value = result.message ?? "";
      } catch (error) {
        note.value = error instanceof Error ? error.message : String(error);
        throw error;
      } finally {
        pending.value = false;
        if (!mergeId.value) emit("refresh");
      }
    },
  });
}
</script>
<template>
  <section class="worktree-card" aria-label="Рабочая копия задачи">
    <div class="worktree-bar">
      <div class="worktree-branch">
        <ProjectorIcon name="git-branch" aria-hidden="true" />
        <code>{{ copy.branch }}</code>
      </div>
      <div class="worktree-actions">
        <UiButton
          v-for="{ action, title, icon, appearance, tone } in actions"
          :key="action"
          size="sm"
          :appearance="appearance"
          :tone="tone"
          :disabled="busy"
          :data-command="prefix + action"
          @click="execute(prefix + action)"
        >
          <ProjectorIcon :name="icon" aria-hidden="true" />
          {{ title }}
        </UiButton>
      </div>
    </div>
    <template v-if="mergeId">
      <UiButton
        size="sm"
        appearance="quiet"
        data-command="ide.workflow.run.open"
        @click="scope.executeCommand('ide.workflow.run.open', { runId: mergeId })"
        >Слияние · {{ merge?.pending ? "Требуется ответ" : "Открыть запуск" }}</UiButton
      >
      <CanvasQuestion
        v-if="merge?.pending && run.projectId"
        :key="merge.pending.stepId"
        :run="merge"
        :question="merge.pending"
        :project-id="run.projectId"
        @refresh="refresh"
      />
    </template>
    <p v-if="error || note" class="worktree-note" role="status">{{ error || note }}</p>
    <pre v-if="diff" class="worktree-diff">{{ diff }}</pre>
  </section>
</template>
<style scoped>
.worktree-card {
  display: grid;
  gap: var(--sp-3);
  min-width: 0;
  padding: var(--sp-3) var(--sp-4);
  border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--line));
  border-radius: var(--r-lg);
  background: color-mix(in srgb, var(--accent) 5%, var(--theme-inset-background, var(--bg-2)));
}
.worktree-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-2) var(--sp-3);
}
.worktree-branch {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  min-width: 0;
}
.worktree-branch svg {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  color: var(--accent);
}
.worktree-branch code {
  padding: 2px 8px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--theme-raised-background, var(--bg-3));
  color: var(--text);
  font: var(--fs-xs) var(--mono);
  overflow-wrap: anywhere;
}
.worktree-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
}
.worktree-actions :deep(svg) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}
.worktree-note {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
}
.worktree-diff {
  margin: 0;
  width: 100%;
  max-height: 50vh;
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--theme-inset-background, var(--bg-sunken));
  color: var(--text-2);
  font: var(--fs-xs) / 1.5 var(--mono);
  overflow: auto;
  white-space: pre;
}
</style>
