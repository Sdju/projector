<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  AgentBot,
  BotGroup,
  BotGroupReplyMode,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import { RoleAvatar } from "../../agent-roles/index.ts";

const props = defineProps<{
  bots: AgentBot[];
  initial?: BotGroup;
  submitLabel?: string;
  busy?: boolean;
  error?: string;
}>();

const emit = defineEmits<{
  submit: [payload: { name: string; memberBotIds: string[]; replyMode: BotGroupReplyMode }];
  cancel: [];
}>();

const name = ref(props.initial?.name ?? "");
const selected = ref<string[]>(
  props.initial?.members.map((m) => m.botId) ?? props.bots.slice(0, 2).map((b) => b.id),
);
const modeKind = ref<"mentions" | "all" | "bot">(props.initial?.replyMode.kind ?? "mentions");
const defaultBotId = ref(
  props.initial?.replyMode.kind === "bot"
    ? props.initial.replyMode.botId
    : (selected.value[0] ?? ""),
);

watch(
  () => props.initial,
  (group) => {
    if (!group) return;
    name.value = group.name;
    selected.value = group.members.map((m) => m.botId);
    modeKind.value = group.replyMode.kind;
    defaultBotId.value =
      group.replyMode.kind === "bot" ? group.replyMode.botId : (selected.value[0] ?? "");
  },
);

const availableIds = computed(() => new Set(props.bots.map((bot) => bot.id)));
const effectiveSelected = computed(() => selected.value.filter((id) => availableIds.value.has(id)));
const unavailableMemberCount = computed(() =>
  props.initial ? props.initial.members.filter((m) => !availableIds.value.has(m.botId)).length : 0,
);
const selectedBots = computed(() => props.bots.filter((bot) => selected.value.includes(bot.id)));

watch([selectedBots, modeKind], ([list, kind]) => {
  if (
    props.bots.length > 0 &&
    kind === "bot" &&
    !list.some((bot) => bot.id === defaultBotId.value)
  ) {
    defaultBotId.value = list[0]?.id ?? "";
  }
});

function toggleBot(botId: string) {
  if (selected.value.includes(botId)) {
    selected.value = selected.value.filter((id) => id !== botId);
  } else {
    selected.value = [...selected.value, botId];
  }
}

const canSubmit = computed(
  () => Boolean(name.value.trim()) && effectiveSelected.value.length > 0 && !props.busy,
);

function submit() {
  if (!canSubmit.value) return;
  const resolvedDefaultBotId = effectiveSelected.value.includes(defaultBotId.value)
    ? defaultBotId.value
    : effectiveSelected.value[0];
  const replyMode: BotGroupReplyMode =
    modeKind.value === "all"
      ? { kind: "all" }
      : modeKind.value === "bot" && resolvedDefaultBotId
        ? { kind: "bot", botId: resolvedDefaultBotId }
        : { kind: "mentions" };
  emit("submit", {
    name: name.value.trim(),
    memberBotIds: effectiveSelected.value,
    replyMode,
  });
}
</script>

<template>
  <form class="group-form" @submit.prevent="submit">
    <UiMessage v-if="error" tone="danger" size="xs" flush>{{ error }}</UiMessage>

    <label class="field">
      <span class="label">Название комнаты</span>
      <UiControl v-model="name" placeholder="Например: Код-ревью" :disabled="busy" required />
    </label>

    <div class="field">
      <span class="label">Участники ({{ effectiveSelected.length }})</span>
      <div v-if="unavailableMemberCount > 0" class="hint">
        Недоступные для этого проекта участники ({{ unavailableMemberCount }}) будут исключены при
        сохранении.
      </div>
      <div v-if="!bots.length" class="hint">
        Нет доступных ботов. Включите режим бота у нужных ролей в настройках.
      </div>
      <div v-else class="bot-list">
        <label
          v-for="bot in bots"
          :key="bot.id"
          class="bot-option"
          :class="{ checked: selected.includes(bot.id) }"
        >
          <input
            type="checkbox"
            :checked="selected.includes(bot.id)"
            :disabled="busy"
            @change="toggleBot(bot.id)"
          />
          <RoleAvatar :avatar="bot.role.avatar" :name="bot.name" :size="20" />
          <span class="bot-name">{{ bot.name }}</span>
          <span class="bot-agent">{{ bot.agent }}</span>
        </label>
      </div>
    </div>

    <div class="field">
      <span class="label">Кто отвечает без @упоминания</span>
      <select v-model="modeKind" class="select" :disabled="busy">
        <option value="mentions">Только по @упоминанию</option>
        <option value="bot">Бот по умолчанию</option>
        <option value="all">Все участники</option>
      </select>
      <select
        v-if="modeKind === 'bot' && selectedBots.length"
        v-model="defaultBotId"
        class="select"
        :disabled="busy"
      >
        <option v-for="bot in selectedBots" :key="bot.id" :value="bot.id">
          {{ bot.name }}
        </option>
      </select>
    </div>

    <div class="actions">
      <UiButton type="button" size="sm" :disabled="busy" @click="emit('cancel')">Отмена</UiButton>
      <UiButton type="submit" appearance="solid" size="sm" :disabled="!canSubmit">
        {{ submitLabel || "Создать" }}
      </UiButton>
    </div>
  </form>
</template>

<style scoped>
.group-form {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}
.field {
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
}
.label {
  font-size: var(--fs-xs);
  color: var(--muted);
  font-weight: 500;
}
.hint {
  font-size: var(--fs-xs);
  color: var(--muted);
}
.bot-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 180px;
  overflow-y: auto;
}
.bot-option {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 5px 8px;
  border-radius: var(--r-sm);
  border: 1px solid var(--line);
  cursor: pointer;
  font-size: var(--fs-sm);
}
.bot-option.checked {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}
.bot-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bot-agent {
  font-size: var(--fs-xs);
  color: var(--muted);
}
.select {
  height: 30px;
  padding: 0 8px;
  border-radius: var(--r-sm);
  border: 1px solid var(--line);
  background: var(--bg-2);
  color: var(--text);
  font-size: var(--fs-sm);
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--sp-2);
}
</style>
