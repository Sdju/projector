<script setup lang="ts">
import type { AgentBot, BotGroup } from "@ai-projector/core/modules/agent-bot/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import { RoleAvatar } from "../../agent-roles/index.ts";

defineProps<{
  group: BotGroup | null;
  memberBots: AgentBot[];
  hasActiveTurns: boolean;
}>();

const emit = defineEmits<{
  mention: [name: string];
  stopAll: [];
  toggleSettings: [];
  remove: [];
}>();
</script>

<template>
  <header class="header" :aria-label="group?.name || 'Общий чат'">
    <div v-if="memberBots.length" class="members">
      <button
        v-for="bot in memberBots"
        :key="bot.id"
        type="button"
        class="member-chip"
        :class="{ paused: bot.paused }"
        :title="
          bot.paused ? `${bot.name} на паузе — нажмите, чтобы упомянуть` : `Упомянуть @${bot.name}`
        "
        @click="emit('mention', bot.name)"
      >
        <RoleAvatar :avatar="bot.role.avatar" :name="bot.name" :size="18" />
        <span class="member-name">{{ bot.name }}</span>
        <span v-if="bot.paused" class="member-paused">пауза</span>
      </button>
    </div>

    <div class="header-actions">
      <UiButton v-if="hasActiveTurns" size="sm" tone="danger" @click="emit('stopAll')">
        Стоп всем
      </UiButton>
      <UiButton
        shape="icon"
        size="sm"
        title="Настройки общего чата"
        aria-label="Настройки общего чата"
        @click="emit('toggleSettings')"
      >
        <ProjectorIcon name="settings" aria-hidden="true" />
      </UiButton>
      <UiButton
        shape="icon"
        size="sm"
        title="Удалить общий чат"
        aria-label="Удалить общий чат"
        @click="emit('remove')"
      >
        <ProjectorIcon name="trash-2" aria-hidden="true" />
      </UiButton>
    </div>
  </header>
</template>

<style scoped>
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  width: 100%;
  max-width: calc(var(--chat-width) + 56px);
  margin: 0 auto;
  padding: var(--sp-2) var(--sp-5) 0;
  flex-shrink: 0;
}
.members {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-1);
  min-width: 0;
  margin-right: auto;
}
.member-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 180px;
  padding: 2px 8px 2px 3px;
  border: 1px solid var(--line);
  border-radius: var(--r-full);
  background: var(--bg-2);
  color: var(--text);
  font-size: var(--fs-2xs);
  font-weight: 500;
}
.member-chip:hover {
  background: var(--hover);
  border-color: var(--line-strong);
}
.member-chip.paused {
  opacity: 0.7;
}
.member-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.member-paused {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.header-actions {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  flex-shrink: 0;
}
@container (max-width: 500px) {
  .header {
    padding: var(--sp-2) var(--sp-3) 0;
  }
  .member-chip {
    max-width: 120px;
  }
}
</style>
