<script setup lang="ts">
import { computed, ref } from "vue";
import {
  isBotGroupTurnActive,
  type AgentBot,
  type BotGroupMessage,
  type BotGroupTurn,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import UiButton from "../../../common/ui/UiButton.vue";
import { ChatConversation } from "../../chat/index.ts";
import type { AgentTurn } from "../../agent-core/index.ts";

const props = defineProps<{
  messages: BotGroupMessage[];
  botsById: Map<string, AgentBot>;
  loading: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  projectId?: string;
}>();

const emit = defineEmits<{
  stop: [turnId: string];
  "load-more": [];
}>();

const history = ref<InstanceType<typeof ChatConversation> | null>(null);

const turns = computed<AgentTurn[]>(() =>
  props.messages.flatMap((message) => [
    {
      id: message.id,
      role: message.author.kind === "owner" ? "user" : "assistant",
      text: message.text,
      content: message.content,
      at: message.createdAt,
      tools: [],
    },
    ...message.turns.map((turn) => ({
      id: turn.id,
      role: "assistant" as const,
      text: turn.text,
      at: turn.createdAt,
      tools: turn.tools ?? [],
      parts: turn.parts,
      failure: turn.error,
    })),
  ]),
);

const groupTurns = computed(() => {
  const result = new Map<string, BotGroupTurn>();
  for (const message of props.messages) {
    for (const turn of message.turns) result.set(turn.id, turn);
  }
  return result;
});

const activeIds = computed(
  () =>
    new Set(
      [...groupTurns.value.values()]
        .filter((turn) => turn.status === "running")
        .map((turn) => turn.id),
    ),
);

function hasStatus(id: string): boolean {
  const status = groupTurns.value.get(id)?.status;
  return (
    status === "queued" || status === "stopped" || Boolean(status && isBotGroupTurnActive(status))
  );
}

function isActive(id: string): boolean {
  const status = groupTurns.value.get(id)?.status;
  return Boolean(status && isBotGroupTurnActive(status));
}

function roleFor(turn: AgentTurn) {
  const groupTurn = groupTurns.value.get(turn.id);
  const author = groupTurn ?? props.messages.find((item) => item.id === turn.id)?.author;
  if (!author || !("botId" in author)) return undefined;
  const role = props.botsById.get(author.botId)?.role;
  return {
    roleId: role?.roleId ?? author.botId,
    name: author.botName,
    avatar: role?.avatar,
    selection: {},
  };
}

function scrollToBottom() {
  history.value?.scrollToBottom();
}

defineExpose({ scrollToBottom });
</script>

<template>
  <ChatConversation
    ref="history"
    :turns="turns"
    :loading="loading"
    :hidden="hasMore ? 1 : 0"
    earlier-label="Показать более ранние сообщения"
    :project-id="projectId"
    :active-ids="activeIds"
    :role-for="roleFor"
    readonly
    @load-earlier="emit('load-more')"
  >
    <template #welcome>
      <div class="empty">
        <p>Сообщений пока нет. Напишите <code>@ИмяБота</code> или <code>@everyone</code>.</p>
      </div>
    </template>
    <template #after-turn="{ turn }">
      <div v-if="hasStatus(turn.id)" class="turn-status">
        <span v-if="groupTurns.get(turn.id)?.status === 'queued'">В очереди</span>
        <span v-else-if="groupTurns.get(turn.id)?.status === 'stopped'">Остановлен</span>
        <UiButton v-if="isActive(turn.id)" size="sm" @click="emit('stop', turn.id)">
          Стоп
        </UiButton>
      </div>
    </template>
  </ChatConversation>
</template>

<style scoped>
.empty {
  margin: auto;
  padding: var(--sp-6);
  color: var(--muted);
  font-size: var(--fs-sm);
  text-align: center;
}
.turn-status {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--sp-2);
  margin: calc(-1 * var(--sp-3)) 0 var(--sp-5);
  color: var(--muted);
  font-size: var(--fs-xs);
}
.turn-status:only-child {
  margin-bottom: 0;
}
</style>
