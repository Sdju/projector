<script setup lang="ts">
import { mentionText, type MessagePart } from "@ai-projector/core/modules/agent-message/index.ts";
import { computed, ref } from "vue";
import {
  previewBotGroupDraftAudience,
  type AgentBot,
  type BotGroup,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { ChatComposer, type ComposerSuggestion } from "../../chat/index.ts";

const props = defineProps<{
  modelValue: string;
  group: BotGroup | null;
  memberBots: AgentBot[];
  projectId?: string;
  disabled?: boolean;
  error?: string;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: string];
  send: [];
  dismiss: [];
  fail: [message: string];
}>();

const parts = defineModel<MessagePart[]>("parts", { default: () => [] });
const draft = computed({
  get: () => props.modelValue,
  set: (value: string) => emit("update:modelValue", value),
});
const composer = ref<InstanceType<typeof ChatComposer>>();
const botsById = computed(() => new Map(props.memberBots.map((bot) => [bot.id, bot])));
const hasMembers = computed(() => props.memberBots.length > 0);

const draftAudience = computed(() => {
  if (!props.group || !hasMembers.value) return null;
  return previewBotGroupDraftAudience(
    parts.value.length ? mentionText(parts.value) : draft.value,
    props.group,
    props.memberBots,
  );
});

const canSend = computed(
  () =>
    !props.disabled &&
    Boolean(props.group) &&
    hasMembers.value &&
    (!draftAudience.value || draftAudience.value.ok),
);

const audienceSummary = computed(() => {
  if (props.group && !hasMembers.value) {
    return "В комнате нет участников — добавьте ботов в настройках";
  }
  const audience = draftAudience.value;
  if (!audience) return "";
  if (!audience.ok) return audience.error;
  if (audience.botIds.length === 0) {
    return "Никто не ответит — укажите @ИмяБота или @everyone";
  }
  const names = audience.botIds
    .map((id) => {
      const bot = botsById.value.get(id);
      if (!bot) return undefined;
      return bot.paused ? `${bot.name} (на паузе)` : bot.name;
    })
    .filter((name): name is string => Boolean(name));
  return `Ответят: ${names.join(", ")}`;
});

const mentions = computed<ComposerSuggestion[]>(() => [
  ...props.memberBots.map((bot) => ({
    key: bot.id,
    label: `@${bot.name}`,
    detail: bot.paused ? "на паузе" : "участник комнаты",
    insert: `@${bot.name} `,
    icon: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
  })),
  ...(props.memberBots.length > 1
    ? [
        {
          key: "everyone",
          label: "@everyone",
          detail: "все участники",
          insert: "@everyone ",
          icon: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3.1a4 4 0 0 1 0 7.8M22 21v-2a4 4 0 0 0-3-3.9"/><circle cx="9" cy="7" r="4"/></svg>',
        },
      ]
    : []),
]);

defineExpose({
  focus: () => composer.value?.focusEnd(),
  audience: draftAudience,
});
</script>

<template>
  <ChatComposer
    ref="composer"
    v-model="draft"
    v-model:parts="parts"
    :busy="false"
    :error="error || ''"
    :copied="false"
    :disabled="!canSend"
    :project-id="projectId"
    :mentions="mentions"
    placeholder="Напишите сообщение… Используйте @ИмяБота или @everyone"
    @submit="emit('send')"
    @dismiss="emit('dismiss')"
    @fail="(message) => emit('fail', message)"
  >
    <template #controls>
      <span
        v-if="audienceSummary"
        class="audience-hint"
        :class="{ invalid: (group && !hasMembers) || (draftAudience && !draftAudience.ok) }"
      >
        {{ audienceSummary }}
      </span>
    </template>
  </ChatComposer>
</template>

<style scoped>
.audience-hint {
  min-width: 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
  overflow-wrap: anywhere;
}
.audience-hint.invalid {
  color: var(--err);
}
</style>
