<script setup lang="ts">
import type {
  AgentDoctorProgress,
  AgentDoctorReport,
  AgentTurn,
  ChatUsage,
  ForkMode,
  MessageChip,
} from "../../agent-core/index.ts";
import type { AgentRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import { AgentTurn as AgentTurnView, type useAgentLens } from "../../agent-turns/index.ts";

defineProps<{
  turns: AgentTurn[];
  shown: AgentTurn[];
  hidden: number;
  firstShown: number;
  role?: AgentRoleSnapshot;
  chatUsage: Map<string, ChatUsage>;
  root?: string;
  answerFormFor: (turn: AgentTurn) => { promotedForm?: string; formAnswered?: boolean };
  lens?: ReturnType<typeof useAgentLens>;
  answerDoctorReport: (turn: AgentTurn) => AgentDoctorReport | undefined;
  doctorProgress: Map<string, AgentDoctorProgress>;
  scheduledResumeId?: string | null;
  busy: boolean;
  copiedTurnId?: string;
  editFrom: number;
  phase: string;
  canRevert: (id: string) => boolean;
}>();
const emit = defineEmits<{
  copy: [id: string, text: string];
  open: [chip: MessageChip];
  edit: [id: string];
  formSubmit: [id: string, text: string, data: unknown, summary?: string];
  rewind: [id: string];
  retry: [id: string];
  quotaResume: [id: string];
  fork: [id: string, mode: ForkMode];
  continue: [];
  version: [id: string, target: number];
  openFile: [path: string];
  revert: [id: string];
  doctorRetry: [id: string];
}>();
</script>

<template>
  <AgentTurnView
    v-for="(turn, offset) in shown"
    :key="turn.id"
    :data-request-id="turn.role === 'user' ? turn.id : undefined"
    :turn="turn"
    :index="hidden + offset"
    :role="role"
    :chat-usage="chatUsage.get(turn.id)"
    :root="root"
    :promoted-form="answerFormFor(turn).promotedForm"
    :lens="turn.role === 'assistant' && turn.id === turns.at(-1)?.id ? lens : undefined"
    :doctor="answerDoctorReport(turn)"
    :doctor-live="doctorProgress.get(turn.id)"
    :resume-scheduled="scheduledResumeId === turn.id"
    :flags="{
      busy,
      last: firstShown + offset === turns.length - 1,
      copied: copiedTurnId === turn.id,
      faded: editFrom >= 0 && firstShown + offset >= editFrom,
      canRevert: canRevert(turn.id),
      formAnswered: answerFormFor(turn).formAnswered,
      phase: turn.role === 'assistant' && turn.id === turns.at(-1)?.id ? phase : undefined,
    }"
    @copy="(id, text) => emit('copy', id, text)"
    @open="(chip) => emit('open', chip)"
    @edit="(id) => emit('edit', id)"
    @form-submit="(id, text, data, summary) => emit('formSubmit', id, text, data, summary)"
    @rewind="(id) => emit('rewind', id)"
    @retry="(id) => emit('retry', id)"
    @quota-resume="(id) => emit('quotaResume', id)"
    @fork="(id, mode) => emit('fork', id, mode)"
    @continue="emit('continue')"
    @version="(id, target) => emit('version', id, target)"
    @open-file="(path) => emit('openFile', path)"
    @revert="(id) => emit('revert', id)"
    @doctor-retry="(id) => emit('doctorRetry', id)"
  />
</template>
