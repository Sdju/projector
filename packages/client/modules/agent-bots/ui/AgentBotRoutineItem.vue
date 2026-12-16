<script setup lang="ts">
import UiButton from "../../../common/ui/UiButton.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import type { BotRoutine } from "@ai-projector/core/modules/agent-bot/index.ts";
import { formatRoutineDate, routineScheduleLabel, routineStatusLabel } from "../model/routines.ts";
import AgentBotRoutineStatus from "./AgentBotRoutineStatus.vue";

defineProps<{ routine: BotRoutine; busy: string }>();
const emit = defineEmits<{
  run: [];
  toggle: [];
  edit: [];
  delete: [];
}>();
</script>

<template>
  <article class="routine-item" :class="{ paused: !routine.enabled }">
    <UiInline justify="between" wrap>
      <strong>{{ routine.name }}</strong>
      <AgentBotRoutineStatus :status="routine.lastStatus" :paused="!routine.enabled" />
    </UiInline>
    <p class="routine-meta">
      {{ routineScheduleLabel(routine.schedule) }} ·
      {{
        routine.enabled
          ? `следующий: ${formatRoutineDate(routine.nextRunAt)}`
          : "автозапуск выключен"
      }}
    </p>
    <p v-if="routine.lastStatus !== 'never'" class="routine-meta">
      Последний запуск: {{ routineStatusLabel(routine.lastStatus) }}
      <template v-if="routine.lastRunAt"> · {{ formatRoutineDate(routine.lastRunAt) }}</template>
    </p>
    <p v-if="routine.lastError" class="routine-error" role="alert">{{ routine.lastError }}</p>
    <UiInline wrap>
      <UiButton
        size="sm"
        :busy="busy === routine.id"
        data-command="ide.agent.bot.routine.run"
        @click="emit('run')"
      >
        Запустить сейчас
      </UiButton>
      <UiButton
        size="sm"
        :disabled="!!busy"
        :data-command="
          routine.enabled ? 'ide.agent.bot.routine.pause' : 'ide.agent.bot.routine.resume'
        "
        @click="emit('toggle')"
      >
        {{ routine.enabled ? "Приостановить" : "Возобновить" }}
      </UiButton>
      <UiButton size="sm" :disabled="!!busy" @click="emit('edit')">Изменить</UiButton>
      <UiButton
        size="sm"
        tone="danger"
        :disabled="!!busy"
        data-command="ide.agent.bot.routine.delete"
        @click="emit('delete')"
      >
        Удалить
      </UiButton>
    </UiInline>
  </article>
</template>

<style scoped>
.routine-item {
  display: grid;
  gap: var(--sp-2);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  padding: var(--sp-3);
}
.routine-item.paused {
  opacity: 0.78;
}
.routine-meta {
  margin: 0;
  color: var(--text-2);
  font-size: var(--fs-xs);
}
.routine-error {
  margin: 0;
  color: var(--err);
  font-size: var(--fs-xs);
  overflow-wrap: anywhere;
}
</style>
