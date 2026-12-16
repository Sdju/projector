<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import type { AgentRecentChat } from "../../agent-core/index.ts";
import RoleChatRow from "./RoleChatRow.vue";

defineProps<{
  chats: AgentRecentChat[];
  showStart?: boolean;
  startDisabled?: boolean;
}>();
const emit = defineEmits<{
  open: [chat: AgentRecentChat];
  remove: [chat: AgentRecentChat];
  start: [];
}>();
</script>

<template>
  <div class="chat-list">
    <RoleChatRow
      v-for="chat in chats"
      :key="chat.chat"
      :chat="chat"
      @open="emit('open', $event)"
      @remove="emit('remove', $event)"
    />
    <button
      v-if="showStart"
      type="button"
      class="start-link"
      :disabled="startDisabled"
      @click="emit('start')"
    >
      <ProjectorIcon name="message-square-plus" class="chat-icon" aria-hidden="true" />
      <span>Начать чат с этой ролью</span>
    </button>
  </div>
</template>

<style scoped>
.chat-list {
  display: grid;
  min-width: 0;
  gap: 1px;
}
.chat-icon {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--faint);
}
.start-link {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-2xs);
  text-align: left;
  cursor: pointer;
}
.start-link:hover:not(:disabled) {
  color: var(--text);
  background: var(--bg-3);
}
</style>
