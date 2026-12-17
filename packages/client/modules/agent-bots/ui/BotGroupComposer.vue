<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import {
  previewBotGroupDraftAudience,
  type AgentBot,
  type BotGroup,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import UiButton from "../../../common/ui/UiButton.vue";

const props = defineProps<{
  modelValue: string;
  group: BotGroup | null;
  memberBots: AgentBot[];
  disabled?: boolean;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: string];
  send: [];
}>();

const inputEl = ref<HTMLTextAreaElement | null>(null);
const mentionIndex = ref(0);
const caret = ref<number | null>(null);
const dismissedMentionStart = ref<number | null>(null);

const draft = computed({
  get: () => props.modelValue,
  set: (value: string) => emit("update:modelValue", value),
});

function syncCaret() {
  caret.value = inputEl.value?.selectionStart ?? draft.value.length;
}

const botsById = computed(() => new Map(props.memberBots.map((bot) => [bot.id, bot])));

const hasMembers = computed(() => props.memberBots.length > 0);

const draftAudience = computed(() => {
  if (!props.group) return null;
  if (!hasMembers.value) return null;
  return previewBotGroupDraftAudience(draft.value, props.group, props.memberBots);
});

const canSend = computed(
  () =>
    !props.disabled &&
    Boolean(props.group) &&
    hasMembers.value &&
    Boolean(draft.value.trim()) &&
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

const mentionSpan = computed(() => {
  const pos = caret.value ?? draft.value.length;
  const before = draft.value.slice(0, pos);
  const match = /(?:^|[^\p{L}\p{N}_.@])@([^@\n]*)$/u.exec(before);
  if (!match) return null;
  const query = match[1];
  const start = pos - query.length - 1;
  if (query.includes(" ")) {
    const q = query.toLocaleLowerCase();
    const matchesMultiWord = props.memberBots.some((bot) =>
      bot.name.toLocaleLowerCase().includes(q),
    );
    if (!matchesMultiWord) return null;
  }
  return { start, end: pos, query };
});

const mentionCandidates = computed(() => {
  if (!mentionSpan.value || dismissedMentionStart.value === mentionSpan.value.start) {
    return [] as { id: string; label: string; insert: string }[];
  }
  const q = mentionSpan.value.query.toLocaleLowerCase();
  const items: { id: string; label: string; insert: string }[] = [
    ...props.memberBots.map((bot) => ({
      id: bot.id,
      label: bot.name,
      insert: `@${bot.name} `,
    })),
    ...(props.memberBots.length > 1
      ? [{ id: "everyone", label: "everyone (все участники)", insert: "@everyone " }]
      : []),
  ];
  return items.filter((item) => !q || item.label.toLocaleLowerCase().includes(q));
});

watch(
  () => props.modelValue,
  (value) => {
    const domPos = inputEl.value?.selectionStart;
    if (domPos !== undefined && domPos <= value.length) {
      caret.value = domPos;
    } else {
      caret.value = value.length;
    }
  },
);

watch(
  () => mentionSpan.value?.start ?? null,
  (start) => {
    if (start !== dismissedMentionStart.value) dismissedMentionStart.value = null;
  },
);

watch(mentionCandidates, () => {
  mentionIndex.value = 0;
});

function pickMention(insert: string) {
  const span = mentionSpan.value;
  if (!span) return;
  const nextCaret = span.start + insert.length;
  draft.value = `${draft.value.slice(0, span.start)}${insert}${draft.value.slice(span.end)}`;
  caret.value = nextCaret;
  nextTick(() => {
    inputEl.value?.focus();
    inputEl.value?.setSelectionRange(nextCaret, nextCaret);
  });
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (mentionCandidates.value.length > 0) {
    if (event.key === "Escape") {
      event.preventDefault();
      dismissedMentionStart.value = mentionSpan.value?.start ?? null;
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      mentionIndex.value = (mentionIndex.value + 1) % mentionCandidates.value.length;
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      mentionIndex.value =
        (mentionIndex.value - 1 + mentionCandidates.value.length) % mentionCandidates.value.length;
      return;
    }
    if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
      event.preventDefault();
      const item = mentionCandidates.value[mentionIndex.value];
      if (item) pickMention(item.insert);
      return;
    }
  }
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    if (canSend.value) {
      emit("send");
    }
  }
}

function focus() {
  nextTick(() => {
    const el = inputEl.value;
    if (!el) return;
    el.focus();
    const end = draft.value.length;
    el.setSelectionRange(end, end);
    caret.value = end;
  });
}

defineExpose({ focus, audience: draftAudience });
</script>

<template>
  <div class="composer">
    <div v-if="mentionCandidates.length" class="mention-menu">
      <button
        v-for="(item, idx) in mentionCandidates"
        :key="item.id"
        type="button"
        class="mention-item"
        :class="{ active: idx === mentionIndex }"
        @mousedown.prevent="pickMention(item.insert)"
      >
        @{{ item.label }}
      </button>
    </div>

    <div class="composer-row">
      <textarea
        ref="inputEl"
        v-model="draft"
        class="composer-input"
        rows="2"
        placeholder="Напишите сообщение… Используйте @ИмяБота или @everyone"
        :disabled="disabled || !group"
        @input="syncCaret"
        @click="syncCaret"
        @keyup="syncCaret"
        @keydown="onKeydown"
      />
      <UiButton appearance="solid" size="sm" :disabled="!canSend" @click="emit('send')">
        Отправить
      </UiButton>
    </div>

    <div
      v-if="audienceSummary"
      class="audience-hint"
      :class="{ invalid: (group && !hasMembers) || (draftAudience && !draftAudience.ok) }"
    >
      {{ audienceSummary }}
    </div>
  </div>
</template>

<style scoped>
.composer {
  position: relative;
  border-top: 1px solid var(--line);
  padding: var(--sp-3) var(--sp-4);
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
  background: var(--bg-2);
}
.mention-menu {
  position: absolute;
  bottom: 100%;
  left: var(--sp-4);
  margin-bottom: 6px;
  min-width: 220px;
  max-height: 180px;
  overflow-y: auto;
  border-radius: var(--r-md);
  border: 1px solid var(--line);
  background: var(--bg-2);
  box-shadow: var(--shadow-popover);
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: var(--z-popover);
}
.mention-item {
  text-align: left;
  padding: 6px 10px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text);
  font-size: var(--fs-sm);
  cursor: pointer;
}
.mention-item.active,
.mention-item:hover {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}
.composer-row {
  display: flex;
  align-items: flex-end;
  gap: var(--sp-2);
}
.composer-input {
  flex: 1;
  min-height: 44px;
  max-height: 160px;
  resize: vertical;
  padding: 8px 10px;
  border-radius: var(--r-sm);
  border: 1px solid var(--line);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: var(--fs-sm);
}
.audience-hint {
  font-size: var(--fs-xs);
  color: var(--muted);
}
.audience-hint.invalid {
  color: var(--err);
}
</style>
