<script setup lang="ts">
import { computed } from "vue";
import type {
  BotWaitStatus,
  RoutineLastStatus,
  RoutineRunStatus,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { routineStatusLabel } from "../model/routines.ts";

const props = defineProps<{
  status: RoutineLastStatus | RoutineRunStatus | BotWaitStatus;
  /** The routine is disabled: its last status is not the current schedule state. */
  paused?: boolean;
}>();
const label = computed(() => (props.paused ? "приостановлено" : routineStatusLabel(props.status)));
</script>

<template>
  <span class="routine-status" :data-status="status">{{ label }}</span>
</template>

<style scoped>
.routine-status {
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  padding: 1px 6px;
  font-size: var(--fs-2xs);
  white-space: nowrap;
}
.routine-status[data-status="failed"],
.routine-status[data-status="interrupted"],
.routine-status[data-status="missed"],
.routine-status[data-status="skipped"] {
  color: var(--err);
  border-color: color-mix(in srgb, var(--err) 50%, var(--line));
}
.routine-status[data-status="succeeded"] {
  color: var(--ok, var(--text));
}
</style>
