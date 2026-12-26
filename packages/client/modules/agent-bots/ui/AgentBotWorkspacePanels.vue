<script setup lang="ts">
import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";
import AgentBotItems from "./AgentBotItems.vue";
import AgentBotMemoryCard from "./AgentBotMemoryCard.vue";
import AgentBotRoutines from "./AgentBotRoutines.vue";
import AgentBotWaits from "./AgentBotWaits.vue";

defineProps<{
  bot: AgentBot;
  memory: string;
  memoryDraft: string;
  busy: boolean;
  savingMemory: boolean;
}>();

const emit = defineEmits<{
  "update:memoryDraft": [value: string];
  saveMemory: [];
  forgetMemory: [fact: string];
}>();
</script>

<template>
  <AgentBotRoutines :bot="bot" />
  <AgentBotItems :bot="bot" />
  <AgentBotWaits :bot="bot" />
  <AgentBotMemoryCard
    :memory="memory"
    :draft="memoryDraft"
    :busy="busy"
    :saving="savingMemory"
    @update:draft="emit('update:memoryDraft', $event)"
    @save="emit('saveMemory')"
    @forget="emit('forgetMemory', $event)"
  />
</template>
