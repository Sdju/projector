<script setup lang="ts">
import { nextTick, ref } from "vue";
import {
  isBotGroupTurnActive,
  type AgentBot,
  type BotGroupMessage,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import { RoleAvatar } from "../../agent-roles/index.ts";
import { MarkdownView } from "../../markdown/index.ts";

defineProps<{
  messages: BotGroupMessage[];
  botsById: Map<string, AgentBot>;
  loading: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
}>();

const emit = defineEmits<{
  stop: [turnId: string];
  "load-more": [];
}>();

const listEl = ref<HTMLElement | null>(null);

function scrollToBottom() {
  nextTick(() => {
    if (listEl.value) listEl.value.scrollTop = listEl.value.scrollHeight;
  });
}

defineExpose({ scrollToBottom });
</script>

<template>
  <div ref="listEl" class="timeline">
    <UiLoader v-if="loading && !messages.length" size="sm" align="center">
      Загружаю историю комнаты…
    </UiLoader>

    <div v-else-if="!messages.length" class="empty">
      <p>Сообщений пока нет. Напишите <code>@ИмяБота</code> или <code>@everyone</code>.</p>
    </div>

    <div v-if="hasMore" class="load-more">
      <UiButton size="sm" :disabled="loadingMore" @click="emit('load-more')">
        {{ loadingMore ? "Загружаю…" : "Показать более ранние сообщения" }}
      </UiButton>
    </div>

    <article v-for="msg in messages" :key="msg.id" class="message-group">
      <div class="owner-bubble">
        <div class="owner-meta">{{ msg.author.kind === "owner" ? "Вы" : msg.author.botName }}</div>
        <div class="owner-text">{{ msg.text }}</div>
      </div>

      <div v-if="msg.turns.length" class="turns">
        <div v-for="turn in msg.turns" :key="turn.id" class="turn-card" :class="turn.status">
          <div class="turn-head">
            <RoleAvatar
              :avatar="botsById.get(turn.botId)?.role.avatar"
              :name="turn.botName"
              :size="20"
            />
            <strong class="turn-bot">{{ turn.botName }}</strong>
            <span class="turn-agent">{{ turn.agent }}</span>
            <UiBadge v-if="turn.status === 'queued' || turn.status === 'running'" tone="info">
              {{ turn.status === "queued" ? "в очереди" : "думает…" }}
            </UiBadge>
            <UiBadge v-else-if="turn.status === 'stopped'" tone="neutral">остановлен</UiBadge>
            <UiBadge v-else-if="turn.status === 'error'" tone="danger">ошибка</UiBadge>
            <UiButton
              v-if="isBotGroupTurnActive(turn.status)"
              size="sm"
              class="turn-stop"
              @click="emit('stop', turn.id)"
            >
              Стоп
            </UiButton>
          </div>

          <div v-if="turn.text" class="turn-text">
            <MarkdownView :text="turn.text" />
          </div>
          <div v-if="turn.error" class="turn-error">{{ turn.error }}</div>
          <div
            v-if="!turn.text && !turn.error && isBotGroupTurnActive(turn.status)"
            class="turn-pending"
          >
            Ожидаю ответ…
          </div>
        </div>
      </div>
    </article>
  </div>
</template>

<style scoped>
.timeline {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--sp-4);
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}
.empty {
  color: var(--muted);
  font-size: var(--fs-sm);
  text-align: center;
  margin-top: var(--sp-6);
}
.message-group {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}
.owner-bubble {
  align-self: flex-end;
  max-width: 82%;
  padding: var(--sp-2) var(--sp-3);
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-2));
  border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--line));
}
.owner-meta {
  font-size: var(--fs-xs);
  color: var(--muted);
  margin-bottom: 2px;
}
.owner-text {
  white-space: pre-wrap;
  word-break: break-word;
  font-size: var(--fs-sm);
}
.turns {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}
.turn-card {
  padding: var(--sp-3);
  border-radius: var(--r-md);
  border: 1px solid var(--line);
  background: var(--bg-2);
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}
.turn-card.error {
  border-color: color-mix(in srgb, var(--err) 45%, var(--line));
}
.turn-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.turn-bot {
  font-size: var(--fs-sm);
}
.turn-agent {
  font-size: var(--fs-xs);
  color: var(--muted);
}
.turn-stop {
  margin-left: auto;
}
.load-more {
  display: flex;
  justify-content: center;
}
.turn-text {
  word-break: break-word;
  font-size: var(--fs-sm);
  line-height: 1.5;
}
.turn-error {
  font-size: var(--fs-xs);
  color: var(--err);
}
.turn-pending {
  font-size: var(--fs-xs);
  color: var(--muted);
}
</style>
