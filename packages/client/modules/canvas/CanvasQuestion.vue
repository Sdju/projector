<script setup lang="ts">
import { UiMessage } from "../ui/UiMessage/index.ts";
import { permissionTone } from "../chat/index.ts";
import { computed, ref, useId } from "vue";
import type {
  WorkflowRun,
  WorkflowPendingQuestion,
} from "@ai-projector/core/modules/workflows/index.ts";
import { useCommandScope } from "../ui/commands/index.ts";
import { ProjectorIcon } from "../ui/icons/index.ts";
import { UiBadge } from "../ui/UiBadge/index.ts";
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

const judgeTone = computed(() => permissionTone(props.question.judge));
const judgeIcons = {
  neutral: "shield-check",
  warning: "shield-alert",
  danger: "shield-x",
} as const;
</script>
<template>
  <form
    class="question"
    :class="{ 'is-confirm': question.confirm }"
    @submit.prevent="execute(command, { value: input })"
  >
    <div class="question-icon" aria-hidden="true">
      <ProjectorIcon :name="question.confirm ? 'shield-alert' : 'message-circle-question'" />
    </div>
    <div class="question-body">
      <div class="question-head">
        <strong>{{ question.confirm ? "Требуется подтверждение" : "Вопрос" }}</strong>
        <UiBadge :tone="question.confirm ? 'warning' : 'info'" mono>
          {{ question.stepId }}
        </UiBadge>
      </div>

      <div v-if="question.judge" class="verdict" :class="`is-${judgeTone}`">
        <div class="verdict-head">
          <ProjectorIcon :name="judgeIcons[judgeTone]" aria-hidden="true" />
          <UiBadge :tone="judgeTone">
            Судья · {{ question.judge.score }}/5 · {{ question.judge.label }}
          </UiBadge>
        </div>
        <span class="verdict-text">{{ question.judge.reason }}</span>
        <span v-if="question.judge.effect" class="verdict-effect">{{ question.judge.effect }}</span>
      </div>

      <pre v-if="question.confirm" class="confirm-prompt">{{ question.prompt }}</pre>
      <p v-else class="question-prompt">{{ question.prompt }}</p>

      <div class="answers">
        <template v-if="question.options?.length">
          <UiButton
            v-for="(opt, idx) in question.options"
            :key="opt.id"
            type="button"
            size="sm"
            :appearance="idx === 0 ? 'solid' : 'outline'"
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
            appearance="inset"
            :aria-label="question.prompt"
            :placeholder="question.placeholder || 'Введите ответ…'"
            :disabled="busy"
            grow
          />
          <UiButton type="submit" size="sm" appearance="solid" :data-command="command" :busy="busy">
            Ответить
          </UiButton>
        </template>
      </div>
      <UiMessage v-if="error" role="alert" tone="danger" size="xs" flush wrap>{{
        error
      }}</UiMessage>
    </div>
  </form>
</template>
<style scoped>
.question {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-3);
  padding: var(--sp-4);
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--line));
  border-radius: var(--r-lg);
  background: color-mix(in srgb, var(--accent) 7%, var(--theme-inset-background, var(--bg-2)));
  overflow-wrap: anywhere;
}
.question.is-confirm {
  border-color: color-mix(in srgb, var(--warn) 55%, var(--line));
  background: color-mix(in srgb, var(--warn) 8%, var(--theme-inset-background, var(--bg-2)));
}
.question-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: var(--accent);
}
.question.is-confirm .question-icon {
  background: color-mix(in srgb, var(--warn) 15%, transparent);
  color: var(--warn);
}
.question-icon svg {
  width: 18px;
  height: 18px;
}
.question-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-3);
  flex: 1;
  min-width: 0;
}
.question-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.question-head strong {
  color: var(--text);
  font-size: var(--fs-md);
  font-weight: 600;
}
.verdict {
  display: grid;
  gap: var(--sp-1);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--theme-inset-background, var(--bg-2));
  font-size: var(--fs-xs);
}
.verdict-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.verdict-head svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--muted);
}
.verdict.is-warning .verdict-head svg {
  color: var(--warn);
}
.verdict.is-danger .verdict-head svg {
  color: var(--err);
}
.verdict-text {
  color: var(--text-2);
}
.verdict-effect {
  color: var(--muted);
}
.confirm-prompt {
  margin: 0;
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--theme-inset-background, var(--bg-sunken));
  color: var(--text);
  max-height: 30vh;
  overflow: auto;
  white-space: pre-wrap;
  font: var(--fs-xs) / 1.5 var(--mono);
}
.question-prompt {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-sm);
  line-height: 1.5;
  white-space: pre-wrap;
}
.answers {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
}
.answers :deep(button) {
  max-width: 100%;
  white-space: normal;
}

@media (max-width: 560px) {
  .question {
    flex-direction: column;
    padding: var(--sp-3);
  }
}
</style>
