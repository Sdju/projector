<script setup lang="ts">
import { ref, useId } from "vue";
import type {
  WorkflowRun,
  WorkflowPendingQuestion,
} from "@ai-projector/core/modules/workflows/index.ts";
import { useCommandScope } from "../ui/commands/index.ts";
import { UiButton } from "../ui/UiButton/index.ts";
import { UiControl } from "../ui/UiControl/index.ts";
import { answerWorkflowRun, canvasRunAction } from "../workflows/index.ts";

const props = defineProps<{
  run: WorkflowRun;
  question: WorkflowPendingQuestion;
  projectId: string;
}>();
const emit = defineEmits<{ refresh: [] }>();
const input = ref(props.question.defaultValue ?? "");
const busy = ref(false);
const error = ref("");
const { scope, run: execute } = useCommandScope("canvas-question:" + useId(), () => ({
  surface: "canvas",
  projectId: props.projectId,
  runId: props.run.id,
  stepId: props.question.stepId,
}));
const command = "ide.canvas.workflow.answer";
scope.registerCommand({
  id: command,
  title: "Ответить на вопрос workflow",
  description: "Продолжить текущий шаг workflow из Canvas.",
  arguments: { value: "Текст ответа или ID варианта" },
  run: async (args) => {
    if (busy.value) return;
    const value = args && typeof args === "object" && "value" in args ? args.value : input.value;
    if (
      typeof value !== "string" ||
      (props.question.options?.length && !props.question.options.some((o) => o.id === value))
    )
      throw new Error("Проверьте ответ");
    busy.value = true;
    error.value = "";
    try {
      if (props.run.canvas?.exclusive)
        await canvasRunAction(props.run, { action: "answer", value, rev: props.run.rev });
      else await answerWorkflowRun(props.run.id, value, props.run.rev);
    } catch (cause) {
      error.value = String(cause);
      throw cause;
    } finally {
      busy.value = false;
      emit("refresh");
    }
  },
});
</script>
<template>
  <form @submit.prevent="execute(command, { value: input })">
    <p>{{ question.prompt }}</p>
    <template v-if="question.options?.length">
      <UiButton
        v-for="opt in question.options"
        :key="opt.id"
        type="button"
        :data-command="command"
        :title="opt.description"
        :disabled="busy"
        @click="execute(command, { value: opt.id })"
        >{{ opt.label }}</UiButton
      >
    </template>
    <template v-else>
      <UiControl
        v-model="input"
        :aria-label="question.prompt"
        :placeholder="question.placeholder"
        :disabled="busy"
        grow
      />
      <UiButton type="submit" appearance="solid" :data-command="command" :busy="busy"
        >Ответить</UiButton
      >
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
  </form>
</template>
<style scoped>
form {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
p {
  width: 100%;
  margin: 0;
  white-space: pre-wrap;
}
</style>
