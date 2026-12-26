<script setup lang="ts">
import { computed } from "vue";
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiButton } from "../../ui/UiButton/index.ts";
import { UiInline } from "../../ui/UiInline/index.ts";
import { zenMode } from "../../ui/runtime/index.ts";
import type { AgentTurn, ChatUsage } from "../../agent-core/index.ts";
import type { AgentDoctorProgress, AgentDoctorReport } from "../../agent-core/index.ts";
import AgentUsageInfo from "./AgentUsageInfo.vue";
import AgentDoctorNote from "./AgentDoctorNote.vue";
import { useTurnStamp } from "../model/turn-stamp.ts";

const props = defineProps<{
  turn: AgentTurn;
  busy: boolean;
  last: boolean;
  copied: boolean;
  readonly: boolean;
  /** Tokens and cost of the chat up to this answer. */
  chatUsage?: ChatUsage;
  /** What Answer Doctor did with this answer, when it changed the visible markup. */
  doctor?: AgentDoctorReport;
  /** What Answer Doctor is doing right now; absent until the check finds a problem. */
  doctorLive?: AgentDoctorProgress;
}>();
const emit = defineEmits<{
  fork: [];
  canvas: [];
  copy: [];
  retry: [];
  continue: [];
  doctorRetry: [];
}>();

const { written, stamp, stampFull } = useTurnStamp(() => props.turn.at);
const visible = computed(
  () => !!props.turn.text && !(props.busy && props.last) && !props.readonly && !zenMode.value,
);
</script>

<template>
  <UiInline v-if="visible" :gap="0.5" align="normal" justify="normal" class="turn-footer">
    <UiButton
      shape="icon"
      size="sm"
      class="copy-button"
      title="Продолжить в новом чате: копия разговора до этого ответа"
      aria-label="Продолжить в новом чате"
      @click="emit('fork')"
    >
      <ProjectorIcon name="git-fork" aria-hidden="true" />
    </UiButton>
    <UiButton
      shape="icon"
      size="sm"
      class="copy-button"
      :class="{ copied }"
      :aria-label="copied ? 'Ответ скопирован' : 'Копировать ответ'"
      :title="copied ? 'Скопировано' : 'Копировать ответ'"
      @click="emit('copy')"
    >
      <ProjectorIcon name="check" v-if="copied" aria-hidden="true" /><ProjectorIcon
        name="copy"
        v-else
        aria-hidden="true"
      />
    </UiButton>
    <UiButton
      size="sm"
      class="copy-button"
      data-command="ide.canvas.create"
      title="Сохранить ответ и вложения в Canvas"
      @click="emit('canvas')"
      >Canvas</UiButton
    >
    <UiButton
      v-if="last && !turn.failure"
      shape="icon"
      size="sm"
      class="copy-button"
      title="Повторить: получить другой ответ"
      aria-label="Повторить ответ"
      :disabled="busy"
      @click="emit('retry')"
    >
      <ProjectorIcon name="refresh-cw" aria-hidden="true" />
    </UiButton>
    <UiButton
      v-if="last && turn.stopped"
      size="sm"
      title="Ход остановлен на лимите: продолжить с того же места"
      :disabled="busy"
      @click="emit('continue')"
    >
      Продолжить
    </UiButton>
    <AgentUsageInfo v-if="turn.usage" :usage="turn.usage" :chat="chatUsage" class="copy-button" />
    <AgentDoctorNote :report="doctor" :live="doctorLive" @retry="emit('doctorRetry')" />
    <time
      v-if="stamp"
      class="turn-time footer-time"
      :title="stampFull"
      :datetime="written?.toISOString()"
      >{{ stamp }}</time
    >
  </UiInline>
</template>

<style scoped>
.copy-button {
  display: flex;
  margin-top: var(--sp-1);
  opacity: 0;
  color: var(--muted);
  border-color: transparent;
}
.doctor {
  opacity: 0;
}
.doctor.active,
.assistant:hover .doctor,
.doctor:focus-within {
  opacity: 1;
}
.assistant:hover .copy-button,
.copy-button:focus-visible,
.copy-button:focus-within,
.copy-button.copied {
  opacity: 1;
}
.copy-button.copied {
  color: var(--run);
}
.turn-time {
  align-self: center;
  font-size: var(--fs-2xs);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.footer-time {
  margin-top: var(--sp-1);
  opacity: 0;
  color: var(--muted);
}
.assistant:hover .footer-time {
  opacity: 1;
}
</style>
