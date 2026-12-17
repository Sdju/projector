<script setup lang="ts">
import { computed, ref } from "vue";
import type { BotItem } from "@ai-projector/core/modules/agent-bot/index.ts";
import { answerBotItem } from "../../../../agent-bots/index.ts";
import type { AgentQuestionRequest } from "../../../../agent-core/index.ts";
import { AgentQuestions } from "../../../../agent-turns/index.ts";

const props = defineProps<{
  item: BotItem;
  base?: string;
  compact?: boolean;
}>();
const emit = defineEmits<{ answered: [] }>();
const text = ref("");
const busy = ref(false);
const error = ref("");

const questions = computed<AgentQuestionRequest[]>(() =>
  props.item.questions.length
    ? [
        {
          id: props.item.id,
          title: props.item.question || props.item.title,
          questions: props.item.questions,
          custom: props.item.questions.some((entry) => entry.custom === true),
        },
      ]
    : [],
);

async function submit(input: { text?: string; answers?: Record<string, string[]> | null }) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await answerBotItem(props.item.botId, props.item.id, input, props.base);
    text.value = "";
    emit("answered");
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Не удалось передать ответ";
  } finally {
    busy.value = false;
  }
}

function answerStructured(_id: string, answers: Record<string, string[]> | null) {
  return submit({ answers });
}
</script>

<template>
  <div class="item-request">
    <AgentQuestions
      v-if="questions.length"
      :requests="questions"
      :compact="compact"
      @answer="answerStructured"
    />
    <form v-else class="answer" @submit.prevent="submit({ text })">
      <p v-if="item.question" class="question">{{ item.question }}</p>
      <input
        v-model="text"
        class="input"
        :disabled="busy"
        placeholder="Ответ боту"
        aria-label="Ответ боту"
      />
      <button type="submit" class="submit" :disabled="busy || !text.trim()">
        {{ busy ? "Отправляю…" : "Ответить" }}
      </button>
    </form>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.item-request {
  display: grid;
  gap: var(--sp-2);
}
.question {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-xs);
  overflow-wrap: anywhere;
}
.answer {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.input {
  flex: 1;
  min-width: 160px;
  height: 28px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  padding: 0 var(--sp-2);
  background: var(--bg);
  color: var(--text);
  font-size: var(--fs-xs);
}
.submit {
  height: 28px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  padding: 0 var(--sp-3);
  background: var(--active);
  color: var(--text);
  font-size: var(--fs-xs);
  cursor: pointer;
}
.submit:disabled {
  opacity: 0.55;
  cursor: default;
}
.error {
  margin: 0;
  color: var(--err);
  font-size: var(--fs-2xs);
}
</style>
