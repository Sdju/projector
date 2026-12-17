<script setup lang="ts">
import type {
  AgentBot,
  BotGroup,
  BotGroupReplyMode,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import { RoleAvatar } from "../../agent-roles/index.ts";

const props = defineProps<{
  group: BotGroup | null;
  memberBots: AgentBot[];
  botsById: Map<string, AgentBot>;
  hasActiveTurns: boolean;
}>();

const emit = defineEmits<{
  mention: [name: string];
  stopAll: [];
  toggleSettings: [];
  remove: [];
}>();

function replyModeLabel(mode: BotGroupReplyMode): string {
  if (mode.kind === "all") return "отвечают все";
  if (mode.kind === "bot") {
    const name = props.botsById.get(mode.botId)?.name ?? mode.botId;
    return `по умолчанию: ${name}`;
  }
  return "по @упоминанию";
}
</script>

<template>
  <header class="header">
    <div class="header-main">
      <div class="title-row">
        <ProjectorIcon name="messages-square" class="room-icon" aria-hidden="true" />
        <h2 class="title">{{ group?.name || "Общий чат" }}</h2>
        <UiBadge v-if="group" tone="neutral">{{ replyModeLabel(group.replyMode) }}</UiBadge>
      </div>
      <div v-if="memberBots.length" class="members">
        <button
          v-for="bot in memberBots"
          :key="bot.id"
          type="button"
          class="member-chip"
          :class="{ paused: bot.paused }"
          :title="
            bot.paused
              ? `${bot.name} на паузе — нажмите, чтобы упомянуть`
              : `Упомянуть @${bot.name}`
          "
          @click="emit('mention', bot.name)"
        >
          <RoleAvatar :avatar="bot.role.avatar" :name="bot.name" :size="16" />
          <span>{{ bot.name }}</span>
          <span v-if="bot.paused" class="member-paused">пауза</span>
        </button>
      </div>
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
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  border-bottom: 1px solid var(--line);
}
.header-main {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  min-width: 0;
}
.title-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.title {
  margin: 0;
  font-size: var(--fs-md);
  font-weight: 600;
}
.room-icon {
  color: var(--muted);
}
.members {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.member-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: var(--r-full);
  border: 1px solid var(--line);
  background: var(--bg-2);
  color: var(--text);
  font-size: var(--fs-xs);
  cursor: pointer;
}
.member-chip:hover {
  border-color: var(--accent);
}
.member-chip.paused {
  opacity: 0.7;
}
.member-paused {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.header-actions {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
}
</style>
