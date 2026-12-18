<script setup lang="ts">
import { computed } from "vue";
import UiInline from "../../../common/ui/UiInline.vue";
import { zenMode } from "../../../common/utilities/zen-mode.ts";
import type { AgentTurn } from "../../agent-core/index.ts";
import { RoleAvatar } from "../../agent-roles/index.ts";
import {
  roleDisplayName,
  type AgentRoleSnapshot,
} from "@ai-projector/core/modules/agent-role/index.ts";
import type { AgentLens } from "../model/lens.ts";
import { segmentsOf } from "../model/turn-segments.ts";
import AgentMessage from "./AgentMessage.vue";
import AgentNotice from "./AgentNotice.vue";
import AgentLensView from "./AgentLens.vue";
import AgentWork from "./AgentWork.vue";
import AgentChanges from "./AgentChanges.vue";

const props = defineProps<{
  turn: AgentTurn;
  /** Role snapshot of the chat, to show its persona name and avatar on assistant turns. */
  role?: AgentRoleSnapshot;
  projectId: string;
  root?: string;
  /** The form block the chat owns: the composer shows the active one, the user's snapshot the sent one. */
  promotedForm?: string;
  formAnswered: boolean;
  /** The chat's Lens: only the last work group of the last answer shows it. */
  lens?: AgentLens;
  busy: boolean;
  last: boolean;
  phase: string;
  canRevert: boolean;
  readonly: boolean;
}>();
const emit = defineEmits<{ openFile: [path: string]; revert: [] }>();

const segments = computed(() => segmentsOf(props.turn));

// The "Работа" block shows its own current step; dots only fill an answer with nothing yet.
const waiting = computed(() => segments.value.length === 0);
const anyRunning = computed(() => props.turn.tools.some((tool) => tool.status === "running"));
// A note after the work does not finish it: the last work group is still the one being worked on
// until a text block follows.
const currentWork = computed(() => {
  for (let index = segments.value.length - 1; index >= 0; index--) {
    const segment = segments.value[index]!;
    if (segment.type === "text") return "";
    if (segment.type === "work") return segment.key;
  }
  return "";
});
// The Lens panel belongs to one block: the last work group of the answer.
const lastWork = computed(
  () => segments.value.findLast((segment) => segment.type === "work")?.key ?? "",
);
</script>

<template>
  <div v-if="role && !zenMode" class="assistant-speaker">
    <RoleAvatar :avatar="role.avatar" :name="roleDisplayName(role)" :size="20" />
    <span class="speaker-name">{{ roleDisplayName(role) }}</span>
    <span v-if="role.displayName && role.displayName !== role.name" class="speaker-role">{{
      role.name
    }}</span>
  </div>
  <template v-for="segment in segments" :key="segment.key">
    <AgentMessage
      v-if="segment.type === 'text'"
      data-message-part="text"
      :data-part-key="segment.key"
      :text="segment.text"
      :streaming="busy && last && segment === segments.at(-1)"
      :promoted="promotedForm"
      :answered="formAnswered"
      :project-id="projectId"
    />
    <p
      v-else-if="segment.type === 'note'"
      class="user-message note"
      data-message-part="note"
      :data-part-key="segment.key"
    >
      {{ segment.text }}
    </p>
    <AgentNotice
      v-else-if="segment.type === 'notice'"
      data-message-part="notice"
      :data-part-key="segment.key"
      :notice="segment"
    />
    <AgentWork
      v-else-if="!zenMode"
      data-message-part="work"
      :data-part-key="segment.key"
      :items="segment.items"
      :busy="busy"
      :last="last"
      :current="segment.key === currentWork"
      :any-running="anyRunning"
      :root="root"
      :lens="segment.key === lastWork ? lens : undefined"
      @open="(path) => emit('openFile', path)"
    />
  </template>
  <!-- Until the first thought or call there is no work block: Lens sits by the thinking dots. -->
  <AgentLensView
    v-if="waiting && busy && last && lens && lens.state.open && !zenMode"
    :lens="lens"
    class="early"
  />
  <UiInline
    v-if="busy && last && (waiting || (zenMode && !!currentWork) || phase === 'compacting')"
    :gap="2"
    justify="normal"
    class="thinking"
    role="status"
  >
    <UiInline
      as="span"
      :gap="0.75"
      align="normal"
      justify="normal"
      class="thinking-dots"
      aria-hidden="true"
      ><i /><i /><i
    /></UiInline>
    {{ phase === "compacting" ? "Сжимаю историю" : anyRunning ? "Выполняет задачу" : "Думает" }}
  </UiInline>
  <AgentChanges
    v-if="(!busy || !last) && !zenMode"
    :tools="turn.tools"
    :root="root ?? ''"
    :can-revert="canRevert && !busy && !readonly"
    @open="(path) => emit('openFile', path)"
    @revert="emit('revert')"
  />
</template>

<style scoped>
.user-message {
  max-width: 90%;
  margin: 0;
  padding: var(--sp-2) var(--sp-3);
  border-radius: var(--r-lg);
  background: var(--bg-3);
  color: var(--text);
  font-size: var(--chat-fs);
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.note {
  margin: 0 0 var(--sp-3) auto;
}
.assistant-speaker {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: var(--sp-2);
}
.speaker-name {
  color: var(--text);
  font-size: var(--fs-xs);
  font-weight: 600;
}
.speaker-role {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.thinking {
  font-size: var(--fs-xs);
  color: var(--muted);
  padding: var(--sp-1) 0;
}
.thinking-dots i {
  height: 4px;
  width: 4px;
  background: var(--muted);
  border-radius: 50%;
  animation: pulse 1.2s ease-in-out infinite;
}
.thinking-dots i:nth-child(2) {
  animation-delay: 0.15s;
}
.thinking-dots i:nth-child(3) {
  animation-delay: 0.3s;
}
@keyframes pulse {
  0%,
  100% {
    opacity: 0.35;
  }
  50% {
    opacity: 1;
  }
}
@container (max-width: 500px) {
  .user-message {
    max-width: 96%;
  }
}
</style>
