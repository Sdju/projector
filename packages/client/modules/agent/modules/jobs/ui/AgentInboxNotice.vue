<script setup lang="ts">
import { ProjectorIcon } from "../../../../ui/icons/index.ts";
import { computed } from "vue";
import type { TrustNotice } from "@ai-projector/core/modules/trust-notices/index.ts";
import { UiButton } from "../../../../ui/UiButton/index.ts";
import AgentInboxEntry from "./AgentInboxEntry.vue";

const props = defineProps<{
  notice: TrustNotice;
  href: string;
  unread?: boolean;
  busy?: boolean;
}>();
const emit = defineEmits<{ open: [MouseEvent]; read: []; trust: [] }>();

const KIND_LABELS: Record<TrustNotice["kind"], string> = {
  plugin: "плагин",
  appearance: "оформление",
  roles: "роли",
  widgets: "виджеты",
  presets: "пресеты",
  devcontainer: "dev container",
  plugins: "плагины",
  workflows: "workflows",
};

const kind = computed(() => KIND_LABELS[props.notice.kind]);
const action = computed(() =>
  props.notice.scope === "plugin" ? "Открыть плагины" : "Открыть проект",
);
const when = computed(() =>
  new Date(props.notice.createdAt).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }),
);
const meta = computed(() => `${props.notice.name} · ${kind.value} · ${when.value}`);
</script>

<template>
  <AgentInboxEntry
    :href="href"
    :read="!unread"
    tone="warning"
    :topic="notice.title"
    :meta="meta"
    :link-title="action"
    command="ide.inbox.notice.open"
    @open="emit('open', $event)"
  >
    <span class="preview notice-preview">{{ notice.body }}</span>
    <template #actions>
      <UiButton
        shape="icon"
        size="sm"
        title="Вернуть доверие"
        aria-label="Вернуть доверие"
        :busy="busy"
        :disabled="busy"
        @click="emit('trust')"
      >
        <ProjectorIcon name="shield-check" aria-hidden="true" />
      </UiButton>
      <UiButton
        v-if="unread"
        shape="icon"
        size="sm"
        title="Отметить прочитанным"
        aria-label="Отметить прочитанным"
        @click="emit('read')"
      >
        <ProjectorIcon name="check" aria-hidden="true" />
      </UiButton>
    </template>
  </AgentInboxEntry>
</template>

<style scoped>
.notice-preview {
  -webkit-line-clamp: 3;
}
</style>
