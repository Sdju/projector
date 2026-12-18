<script setup lang="ts">
import { nextTick, provide, ref } from "vue";
import type { AgentRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import AgentChatTimeline from "./AgentChatTimeline.vue";
import ChatHistory from "./ChatHistory.vue";
import type { AgentTurn } from "../../agent-core/index.ts";
import AgentTurnView from "./AgentTurn.vue";
import { chatProjectKey } from "../model/image-context.ts";

const props = withDefaults(
  defineProps<{
    turns: AgentTurn[];
    timeline?: AgentTurn[];
    loading: boolean;
    hidden?: number;
    earlierLabel?: string;
    zen?: boolean;
    chatKey?: string;
    projectId?: string;
    readonly?: boolean;
    activeIds?: ReadonlySet<string>;
    roleFor?: (turn: AgentTurn) => AgentRoleSnapshot | undefined;
  }>(),
  { hidden: 0, earlierLabel: undefined, zen: false, chatKey: undefined, projectId: undefined },
);

const emit = defineEmits<{ scroll: []; loadEarlier: []; selectRequest: [id: string] }>();
const history = ref<InstanceType<typeof ChatHistory> | null>(null);
provide(chatProjectKey, props.projectId ?? "");

function scrollToBottom() {
  nextTick(() => {
    const element = history.value?.element;
    if (element) element.scrollTop = element.scrollHeight;
  });
}

defineExpose({
  get element() {
    return history.value?.element;
  },
  scrollToBottom,
});
</script>

<template>
  <ChatHistory
    ref="history"
    :loading="loading"
    :empty="!turns.length"
    :hidden="hidden"
    :earlier-label="earlierLabel"
    :zen="zen"
    :chat-key="chatKey"
    @scroll="emit('scroll')"
    @load-earlier="emit('loadEarlier')"
  >
    <template #welcome><slot name="welcome" /></template>
    <template v-for="(turn, index) in turns" :key="turn.id">
      <slot name="turn" :turn="turn" :index="index">
        <AgentTurnView
          :turn="turn"
          :role="roleFor?.(turn)"
          :flags="{
            readonly,
            busy: activeIds?.has(turn.id),
            last: activeIds?.has(turn.id),
          }"
        />
      </slot>
      <slot name="after-turn" :turn="turn" :index="index" />
    </template>
    <template #timeline>
      <AgentChatTimeline
        v-if="timeline"
        :turns="timeline"
        @select="emit('selectRequest', $event)"
      />
    </template>
  </ChatHistory>
</template>
