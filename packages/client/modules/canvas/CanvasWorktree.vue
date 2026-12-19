<script setup lang="ts">
import { ref, useId } from "vue";
import type { WorkflowRun } from "@ai-projector/core/modules/workflows/index.ts";
import { confirmDialog } from "../../common/utilities/dialog.ts";
import { useCommandScope } from "../ui/commands/index.ts";
import { UiButton } from "../ui/UiButton/index.ts";
import { canvasRunAction } from "../workflows/index.ts";

const props = defineProps<{ run: WorkflowRun; copy: NonNullable<WorkflowRun["taskWorktree"]> }>();
const emit = defineEmits<{ refresh: [] }>();
const busy = ref(false);
const diff = ref("");
const note = ref("");
const { scope, run: execute } = useCommandScope("canvas-copy:" + useId(), () => ({
  surface: "canvas",
  runId: props.run.id,
  worktreeId: props.copy.id,
}));
const actions = [
  {
    action: "diff",
    title: "Показать diff",
    description: "Посмотреть изменения всех этапов задачи с момента создания копии.",
  },
  {
    action: "merge",
    title: "Принять изменения",
    description: "Закоммитить изменения копии и влить их в исходную ветку проекта.",
  },
  {
    action: "discard",
    title: "Отклонить изменения",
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
      busy.value = true;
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
      } finally {
        busy.value = false;
        emit("refresh");
      }
    },
  });
}
</script>
<template>
  <section>
    <code>{{ copy.branch }}</code>
    <UiButton
      v-for="{ action, title } in actions"
      :key="action"
      size="sm"
      :disabled="busy"
      :data-command="prefix + action"
      @click="execute(prefix + action)"
      >{{ title }}</UiButton
    >
    <p v-if="note" role="status">{{ note }}</p>
    <pre v-if="diff">{{ diff }}</pre>
  </section>
</template>
<style scoped>
section {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
  min-width: 0;
}
pre {
  width: 100%;
  max-height: 50vh;
  overflow: auto;
  white-space: pre;
}
</style>
