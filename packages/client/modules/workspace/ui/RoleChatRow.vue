<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiTooltip from "../../../common/ui/UiTooltip.vue";
import type { AgentRecentChat } from "../../agent-core/index.ts";
import { roleChatTime } from "../lib/roles-panel.ts";

const props = defineProps<{ chat: AgentRecentChat }>();
const emit = defineEmits<{ open: [chat: AgentRecentChat]; remove: [chat: AgentRecentChat] }>();
const title = () => props.chat.title || "Без названия";
</script>

<template>
  <div class="chat-row">
    <UiTooltip class="chat-tooltip">
      <template #default="{ describedby }">
        <button
          type="button"
          class="chat-open"
          :aria-describedby="describedby"
          @click="emit('open', chat)"
        >
          <ProjectorIcon name="message-square" class="chat-icon" aria-hidden="true" />
          <span class="chat-title">{{ title() }}</span>
          <span class="chat-time">{{ roleChatTime(chat.updatedAt) }}</span>
        </button>
      </template>
      <template #content>{{ title() }}</template>
    </UiTooltip>
    <button
      type="button"
      class="chat-del"
      title="Удалить чат из истории"
      aria-label="Удалить чат из истории"
      @click="emit('remove', chat)"
    >
      <ProjectorIcon name="x" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.chat-row {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 2px;
  border-radius: var(--r-sm);
}
.chat-row:hover {
  background: var(--bg-3);
}
.chat-tooltip {
  flex: 1;
  min-width: 0;
}
.chat-open {
  width: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border: 0;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.chat-icon {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--faint);
}
.chat-title {
  flex: 1;
  min-width: 0;
  font-size: var(--fs-2xs);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-time {
  flex-shrink: 0;
  font-size: 10px;
  color: var(--faint);
}
.chat-del {
  position: absolute;
  right: 2px;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: var(--r-sm);
  background: var(--bg-3);
  color: var(--faint);
  opacity: 0;
  cursor: pointer;
  padding: 0;
}
.chat-row:hover .chat-del,
.chat-row:focus-within .chat-del {
  opacity: 1;
}
.chat-row:hover .chat-time,
.chat-row:focus-within .chat-time {
  opacity: 0;
}
.chat-del:hover {
  color: var(--err, var(--text));
  background: var(--bg-2);
}
.chat-del svg {
  width: 11px;
  height: 11px;
}
</style>
