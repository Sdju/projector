<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import { RoleAvatar } from "../../agent-roles/index.ts";
import { roleChatTime, type BotPanelEntry } from "../lib/roles-panel.ts";

defineProps<{ entry: BotPanelEntry }>();
const emit = defineEmits<{ open: [botId: string]; edit: [botId: string] }>();
</script>

<template>
  <section class="bot-group">
    <div class="bot-row">
      <button
        type="button"
        class="bot-toggle"
        :disabled="!entry.agent && !entry.bot.role.routerId"
        :title="`Открыть Home Chat: ${entry.bot.name}`"
        data-command="ide.agent.bot.open"
        @click="emit('open', entry.bot.id)"
      >
        <ProjectorIcon name="bot" class="bot-icon" aria-hidden="true" />
        <RoleAvatar
          :avatar="entry.bot.role.avatar"
          :name="entry.bot.name"
          :fallback-icon="entry.agent?.icon ?? 'bot'"
          :size="24"
        />
        <span class="bot-copy">
          <span class="bot-name-row">
            <span class="bot-name">{{ entry.bot.name }}</span>
            <UiBadge tone="neutral">{{ entry.bot.projectId ? "бот" : "бот · все" }}</UiBadge>
            <UiBadge v-if="entry.bot.paused" tone="warning">пауза</UiBadge>
          </span>
          <span class="bot-meta">
            {{ entry.agent?.title ?? "Агент недоступен" }}
            <template v-if="entry.homeChat?.updatedAt">
              · {{ roleChatTime(entry.homeChat.updatedAt) }}
            </template>
          </span>
        </span>
      </button>
      <div class="bot-btns">
        <button
          type="button"
          class="mini-btn"
          :title="`Настроить бота «${entry.bot.name}»`"
          :aria-label="`Настроить бота «${entry.bot.name}»`"
          data-command="ide.agent.bot.edit"
          @click="emit('edit', entry.bot.id)"
        >
          <ProjectorIcon name="settings-2" aria-hidden="true" />
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.bot-group {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.bot-row {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 4px;
  border-radius: var(--r-sm);
}
.bot-row:hover {
  background: var(--bg-3);
}
.bot-toggle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 5px var(--sp-1);
  border: 0;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.bot-icon {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--faint);
}
.bot-copy {
  min-width: 0;
  display: grid;
  gap: 1px;
}
.bot-name-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.bot-name,
.bot-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bot-name {
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text);
}
.bot-meta {
  font-size: var(--fs-2xs);
  color: var(--muted);
}
.bot-btns {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-right: 4px;
  flex-shrink: 0;
}
.mini-btn {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  padding: 0;
}
.mini-btn:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--line);
  background: var(--bg-2);
}
.mini-btn svg {
  width: 13px;
  height: 13px;
}
</style>
