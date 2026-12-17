<script setup lang="ts">
import UiHint from "../../../common/ui/UiHint.vue";
import type { BotActivity } from "../api/routines.ts";
import { formatRoutineDate } from "../model/routines.ts";
import AgentBotRoutineStatus from "./AgentBotRoutineStatus.vue";

defineProps<{ activity: BotActivity[]; loading: boolean }>();

function activityLabel(item: BotActivity): string {
  if (item.kind === "routine") return item.routineName || "Расписание";
  if (item.kind === "job") return item.title || "Завершение задания";
  if (item.kind === "item") return item.title || "Ответ по обязательству";
  return item.kind === "reminder" ? "Напоминание" : "Ожидание";
}

function activityTrigger(item: BotActivity): string {
  if (item.kind !== "routine")
    return item.kind === "job" ? "задание" : item.kind === "item" ? "ответ" : "ожидание";
  return item.trigger === "manual" ? "вручную" : "по расписанию";
}
</script>

<template>
  <div class="activity">
    <h4>Активность</h4>
    <div v-if="activity.length" class="activity-list">
      <div v-for="item in activity" :key="item.id" class="activity-row">
        <AgentBotRoutineStatus :status="item.status" />
        <span class="activity-text">
          {{ activityLabel(item) }} · {{ activityTrigger(item) }} ·
          {{ formatRoutineDate(item.createdAt) }}
          <template v-if="item.resultPreview"> — {{ item.resultPreview }}</template>
          <span v-if="item.error" class="routine-error"> — {{ item.error }}</span>
        </span>
      </div>
    </div>
    <UiHint v-else-if="!loading">Запусков пока не было.</UiHint>
  </div>
</template>

<style scoped>
.activity {
  display: grid;
  gap: var(--sp-2);
  border-top: 1px solid var(--line);
  padding-top: var(--sp-3);
}
.activity-list {
  display: grid;
  gap: var(--sp-2);
}
.activity-row {
  display: flex;
  align-items: baseline;
  gap: var(--sp-2);
  font-size: var(--fs-xs);
}
.activity-text {
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--text-2);
}
.routine-error {
  margin: 0;
  color: var(--err);
  font-size: var(--fs-xs);
  overflow-wrap: anywhere;
}
</style>
