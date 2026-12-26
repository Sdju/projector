<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, provide, ref, watch } from "vue";
import { zenMode } from "../../ui/runtime/index.ts";
import { chatProjectKey, chatImageTurnKey } from "../model/image-context.ts";
import {
  notifyChatMessageMount,
  notifyChatMessageUnmount,
  notifyChatMessageUpdate,
} from "../../plugin-runtime/index.ts";
import { type ForkMode } from "../../agent-core/index.ts";
import type { AgentLens } from "../model/lens.ts";
import type { AgentTurn, ChatUsage, MessageChip } from "../../agent-core/index.ts";
import type { AgentDoctorProgress, AgentDoctorReport } from "../../agent-core/index.ts";
import type { AgentRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import AgentUserTurn from "./AgentUserTurn.vue";
import AgentAssistantBody from "./AgentAssistantBody.vue";
import AgentTurnFailure from "./AgentTurnFailure.vue";
import AgentTurnFooter from "./AgentTurnFooter.vue";

const props = defineProps<{
  turn: AgentTurn;
  /** Zero-based position of the turn in the conversation (for `[data-turn-index]`). */
  index?: number;
  /** Role snapshot of the chat, to show its persona name and avatar on assistant turns. */
  role?: AgentRoleSnapshot;
  /** Tokens and cost of the chat up to this answer. */
  chatUsage?: ChatUsage;
  /** The project folder, to show edited files relative to it. */
  root?: string;
  /** The form block the chat owns: the composer shows the active one, the user's snapshot the sent one. */
  promotedForm?: string;
  /** The chat's Lens: only the last work group of the last answer shows it. */
  lens?: AgentLens;
  /** What Answer Doctor did with this answer, when it changed the visible markup. */
  doctor?: AgentDoctorReport;
  /** What Answer Doctor is doing right now; absent until the check finds a problem. */
  doctorLive?: AgentDoctorProgress;
  /** The chat will continue this answer when its quota resets. */
  resumeScheduled?: boolean;
  /** Per-render state of the turn; `busy`, `last` and `copied` default to false. */
  flags?: {
    busy?: boolean;
    last?: boolean;
    copied?: boolean;
    /** What an edit in progress is about to replace. */
    faded?: boolean;
    /** Files can be taken back to before the request this answer belongs to. */
    canRevert?: boolean;
    /** A conversation only to read (a subagent's): no editing, retrying or rolling back. */
    readonly?: boolean;
    /** The form was already sent: the user's snapshot shows it, so this copy is hidden. */
    formAnswered?: boolean;
    /** What the chat is doing now: `compacting` is shown while the context is summarized. */
    phase?: string;
  };
}>();

const emit = defineEmits<{
  canvas: [id: string];
  copy: [id: string, text: string];
  open: [chip: MessageChip];
  edit: [id: string];
  formSubmit: [id: string, text: string, data: unknown, summary?: string];
  rewind: [id: string];
  retry: [id: string];
  /** Schedule (or cancel) the continuation of an answer stopped on a usage limit. */
  quotaResume: [id: string];
  /** A new chat from this point: before a question (with it in the input) or after an answer. */
  fork: [id: string, mode: ForkMode];
  continue: [];
  version: [id: string, target: number];
  openFile: [path: string];
  revert: [id: string];
  /** The doctor mark was clicked: run another repair attempt for this answer. */
  doctorRetry: [id: string];
}>();

const flags = computed(() => ({
  busy: props.flags?.busy ?? false,
  last: props.flags?.last ?? false,
  copied: props.flags?.copied ?? false,
  faded: props.flags?.faded ?? false,
  canRevert: props.flags?.canRevert ?? false,
  readonly: props.flags?.readonly ?? false,
  formAnswered: props.flags?.formAnswered ?? false,
  phase: props.flags?.phase ?? "",
}));

provide(chatImageTurnKey, () => (props.turn.role === "assistant" ? props.turn.id : undefined));
const projectId = inject(chatProjectKey, "");
const turnEl = ref<HTMLElement>();
const streaming = computed(
  () => props.turn.role === "assistant" && flags.value.busy && flags.value.last,
);
const messageSnapshot = () =>
  turnEl.value
    ? {
        turnId: props.turn.id,
        role: props.turn.role,
        at: props.turn.at ?? 0,
        text: props.turn.text,
        streaming: streaming.value,
        projectId,
        element: turnEl.value,
      }
    : undefined;

onMounted(() => {
  const snapshot = messageSnapshot();
  if (snapshot) notifyChatMessageMount(snapshot);
});
watch(
  () => [props.turn.text, streaming.value] as const,
  () => {
    const snapshot = messageSnapshot();
    if (snapshot) notifyChatMessageUpdate(snapshot);
  },
  { flush: "post" },
);
onBeforeUnmount(() => {
  notifyChatMessageUnmount(props.turn.id, turnEl.value);
});
</script>

<template>
  <article
    ref="turnEl"
    class="turn"
    :class="[turn.role, { faded: flags.faded, zen: zenMode }]"
    :data-turn-id="turn.id"
    :data-turn-role="turn.role"
    :data-turn-index="index"
  >
    <AgentUserTurn
      v-if="turn.role === 'user'"
      :turn="turn"
      :busy="flags.busy"
      :readonly="flags.readonly"
      :project-id="projectId"
      @open="emit('open', $event)"
      @edit="emit('edit', $event)"
      @form-submit="(...args) => emit('formSubmit', ...args)"
      @rewind="emit('rewind', $event)"
      @fork="(...args) => emit('fork', ...args)"
      @version="(...args) => emit('version', ...args)"
    />
    <div v-else class="assistant-body">
      <AgentAssistantBody
        :turn="turn"
        :role="role"
        :project-id="projectId"
        :root="root"
        :promoted-form="promotedForm"
        :form-answered="flags.formAnswered"
        :lens="lens"
        :busy="flags.busy"
        :last="flags.last"
        :phase="flags.phase"
        :can-revert="flags.canRevert"
        :readonly="flags.readonly"
        @open-file="(path) => emit('openFile', path)"
        @revert="emit('revert', turn.id)"
      />
      <AgentTurnFailure
        :turn="turn"
        :busy="flags.busy"
        :last="flags.last"
        :readonly="flags.readonly"
        :resume-scheduled="resumeScheduled"
        @quota-resume="emit('quotaResume', turn.id)"
        @retry="emit('retry', turn.id)"
      />
      <AgentTurnFooter
        :turn="turn"
        :busy="flags.busy"
        :last="flags.last"
        :copied="flags.copied"
        :readonly="flags.readonly"
        :chat-usage="chatUsage"
        :doctor="doctor"
        :doctor-live="doctorLive"
        @fork="emit('fork', turn.id, 'after')"
        @canvas="emit('canvas', turn.id)"
        @copy="emit('copy', turn.id, turn.text)"
        @retry="emit('retry', turn.id)"
        @continue="emit('continue')"
        @doctor-retry="emit('doctorRetry', turn.id)"
      />
    </div>
  </article>
</template>

<style scoped>
.turn {
  min-width: 0;
  margin-bottom: var(--sp-5);
}
.turn.faded {
  opacity: 0.45;
}
.turn:last-child {
  margin-bottom: 0;
}
.user {
  padding-left: var(--sp-6);
}
.assistant-body {
  min-width: 0;
}
@container (max-width: 500px) {
  .user {
    padding-left: var(--sp-4);
  }
}
</style>
