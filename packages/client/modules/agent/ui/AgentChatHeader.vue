<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiTooltip from "../../../common/ui/UiTooltip.vue";
import type { JudgeOverride } from "@ai-projector/core/modules/agent-judge/index.ts";
import {
  roleDisplayName,
  type AgentRoleSnapshot,
} from "@ai-projector/core/modules/agent-role/index.ts";
import type { AgentRecentChat, AgentSessionInfo } from "../../agent-core/index.ts";
import { RoleAvatar } from "../../agent-roles/index.ts";
import AgentChatOptions from "./AgentChatOptions.vue";
import AgentSessions from "./AgentSessions.vue";

defineProps<{
  taskHead?: HTMLElement;
  zen: boolean;
  compact: boolean;
  lens: boolean;
  side: boolean;
  canDownload: boolean;
  canIsolate: boolean;
  backend: string;
  chat: string;
  loading: boolean;
  featureOverrides?: string[];
  judgeOverride?: JudgeOverride;
  role?: AgentRoleSnapshot;
  agentUnavailable: boolean;
  sessions: AgentSessionInfo[];
  sessionsLoading: boolean;
  sessionsError: string;
  activeSession?: string;
  editableSessions: boolean;
  deletableSessions: boolean;
  busy: boolean;
  hasTurns: boolean;
  recentChats: AgentRecentChat[];
  recentLoading: boolean;
  recentError: string;
  unavailableAgent: (backend: string) => boolean;
}>();
const isolate = defineModel<boolean>("isolate", { required: true });
const emit = defineEmits<{
  lens: [];
  side: [];
  download: [];
  "update:featureOverrides": [overrides: string[] | undefined];
  "update:judgeOverride": [override: JudgeOverride | undefined];
  openHistory: [];
  changeSession: [id: string, change: { title?: string; pinned?: boolean }];
  remove: [target: string | { chat: string }];
  pick: [id: string];
  openRecent: [chat: string, title: string];
  newChat: [];
}>();
</script>

<template>
  <Teleport :to="taskHead ?? 'body'" :disabled="!taskHead">
    <AgentChatOptions
      :zen="zen"
      :compact="compact"
      :lens="lens"
      :side="side"
      :can-download="canDownload"
      :can-isolate="canIsolate"
      v-model:isolate="isolate"
      :backend="backend"
      :chat="chat"
      :loading="loading"
      :feature-overrides="featureOverrides"
      :judge-override="judgeOverride"
      @lens="emit('lens')"
      @side="emit('side')"
      @download="emit('download')"
      @update:feature-overrides="emit('update:featureOverrides', $event)"
      @update:judge-override="emit('update:judgeOverride', $event)"
    >
      <span v-if="role" class="role-pill" :title="`Роль: ${role.name}`">
        <RoleAvatar :avatar="role.avatar" :name="roleDisplayName(role)" :size="18" />
        <span class="role-pill-name">{{ roleDisplayName(role) }}</span>
      </span>
      <UiTooltip v-if="agentUnavailable">
        <template #default="{ describedby }">
          <span
            class="readonly-mark"
            tabindex="0"
            role="status"
            aria-label="Только чтение: агент недоступен"
            :aria-describedby="describedby"
          >
            <ProjectorIcon name="lock" aria-hidden="true" />
          </span>
        </template>
        <template #content>
          <span class="readonly-title"><strong>Только чтение</strong></span>
          <span class="readonly-line"
            >Агент недоступен: сохранённая история открыта, новые сообщения отправить нельзя.</span
          >
        </template>
      </UiTooltip>
      <AgentSessions
        :native="{
          sessions: agentUnavailable ? [] : sessions,
          loading: sessionsLoading,
          error: sessionsError,
        }"
        :disabled="busy"
        :active="activeSession"
        :editable="editableSessions"
        :deletable="deletableSessions"
        :recent="{ items: recentChats, loading: recentLoading, error: recentError }"
        :agent-unavailable="unavailableAgent"
        @open="emit('openHistory')"
        @change="(id, change) => emit('changeSession', id, change)"
        @remove="(target) => emit('remove', target)"
        @pick="(id) => emit('pick', id)"
        @open-recent="(chat, title) => emit('openRecent', chat, title)"
      />
      <UiButton
        v-if="hasTurns"
        shape="icon"
        size="sm"
        title="Новый чат"
        aria-label="Новый чат"
        :disabled="busy"
        @click="emit('newChat')"
      >
        <ProjectorIcon name="square-pen" aria-hidden="true" />
      </UiButton>
    </AgentChatOptions>
  </Teleport>
</template>

<style scoped>
.role-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-right: auto;
  align-self: center;
  max-width: 220px;
  padding: 2px 8px 2px 3px;
  border: 1px solid var(--line);
  border-radius: var(--r-full);
  background: var(--bg-2);
  color: var(--text);
  font-size: var(--fs-2xs);
  font-weight: 500;
}
/* Место инструментов чата в шапке открытой задачи: строка шапки остаётся одна. */
.task-head-tools {
  display: flex;
  align-items: center;
  flex: none;
}
.task-head-tools .role-pill {
  margin-right: 0;
}
.role-pill-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Чат только для чтения: спокойная отметка-состояние вместо предупреждения в шапке. */
.readonly-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--control-h-sm);
  height: var(--control-h-sm);
  border-radius: var(--r-md);
  color: var(--warn);
  outline: none;
  cursor: help;
}
.readonly-mark:hover,
.readonly-mark:focus-visible {
  background: var(--hover);
}
.readonly-mark svg {
  width: 15px;
  height: 15px;
  flex: none;
}
.readonly-title {
  display: block;
  margin-bottom: var(--sp-1);
}
.readonly-line {
  display: block;
}
</style>
