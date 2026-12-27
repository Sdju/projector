import { computed, getCurrentInstance, provide, type Ref } from "vue";
import { useAnswerForm } from "./answer-form.ts";
import { useAnswerDoctor } from "./answer-doctor.ts";
import { chatChipOpenKey, useChipActions } from "./use-chip-actions.ts";
import { useChatCopy } from "./use-chat-copy.ts";
import { bannerErrorOf } from "./banner-error.ts";

type ChatAnswerOptions = Parameters<typeof useAnswerForm>[0] &
  Parameters<typeof useAnswerDoctor>[0] & {
    projectId: string;
    api: Parameters<typeof useChipActions>[1];
    error: Ref<string>;
  };

/** Actions shared by the answer in the conversation and the form in the composer. */
export function useChatAnswers(options: ChatAnswerOptions) {
  const { error, turns, projectId, api } = options;
  const { pendingForm, answerFormFor, submitComposerForm, submitTurnForm } = useAnswerForm(options);
  const {
    progress: doctorProgress,
    reportFor: answerDoctorReport,
    retry,
  } = useAnswerDoctor(options);
  function retryDoctor(id: string) {
    const turn = turns.value.find((item) => item.id === id);
    if (turn) void retry(turn);
  }
  const { open: openChip, image: chipPreview } = useChipActions(projectId, api, (message) => {
    error.value = message;
  });
  if (getCurrentInstance()) provide(chatChipOpenKey, openChip);
  const { copied, copyError, copyMessage } = useChatCopy();
  function dismissError() {
    error.value = "";
    copyError.value = "";
  }
  const bannerError = computed(() => bannerErrorOf(error.value, copyError.value, turns.value));
  return {
    pendingForm,
    answerFormFor,
    submitComposerForm,
    submitTurnForm,
    doctorProgress,
    answerDoctorReport,
    retryDoctor,
    openChip,
    chipPreview,
    copied,
    copyError,
    copyMessage,
    dismissError,
    bannerError,
  };
}
