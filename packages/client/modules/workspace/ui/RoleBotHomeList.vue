<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { roleChatTime, type BotPanelEntry } from "../lib/roles-panel.ts";

defineProps<{ bots: BotPanelEntry[] }>();
const emit = defineEmits<{ open: [botId: string] }>();
</script>

<template>
  <div v-if="bots.length" class="bot-home-list">
    <button
      v-for="botEntry in bots"
      :key="botEntry.bot.id"
      type="button"
      class="bot-home-row"
      :disabled="!botEntry.agent && !botEntry.bot.role.routerId"
      :title="`Открыть Home Chat: ${botEntry.bot.name}`"
      data-command="ide.agent.bot.open"
      @click="emit('open', botEntry.bot.id)"
    >
      <ProjectorIcon name="bot" class="bot-home-icon" aria-hidden="true" />
      <span class="bot-home-title">
        Home Chat<template v-if="bots.length > 1">
          · {{ botEntry.bot.projectId ? "проект" : "все проекты" }}
        </template>
      </span>
      <span v-if="botEntry.homeChat?.updatedAt" class="bot-home-time">
        {{ roleChatTime(botEntry.homeChat.updatedAt) }}
      </span>
    </button>
  </div>
</template>

<style scoped>
.bot-home-list {
  display: grid;
  gap: 2px;
  padding-left: 16px;
}
.bot-home-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  width: 100%;
  min-width: 0;
  padding: 5px var(--sp-2);
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text);
  font-size: var(--fs-xs);
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}
.bot-home-row:hover:not(:disabled) {
  background: var(--bg-3);
}
.bot-home-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
  color: var(--accent, var(--muted));
}
.bot-home-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bot-home-time {
  flex-shrink: 0;
  font-size: var(--fs-2xs);
  color: var(--faint);
}
</style>
