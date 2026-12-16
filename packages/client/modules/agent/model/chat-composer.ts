import { computed } from "vue";
import { useMcpServers } from "../modules/panels/index.ts";
import { useAnswerForm } from "./answer-form.ts";
import { useStartPreset } from "./start-preset.ts";
import { useAnswerDoctor } from "./answer-doctor.ts";
import { useChipActions } from "./use-chip-actions.ts";
import { useChatCopy } from "./use-chat-copy.ts";
import { bannerErrorOf } from "./banner-error.ts";
import { executeWorkflowPreset } from "../../agent-presets/index.ts";
import type { useAgentChatSession, AgentChatProps } from "./chat-session.ts";
import type { AgentPresetView } from "@ai-projector/core/modules/agent-preset/index.ts";

/** Everything the composer slot and answer-side panels need: forms, presets, doctor and chips. */
export function useChatComposer(options: {
  props: AgentChatProps;
  session: ReturnType<typeof useAgentChatSession>;
  toBottom: () => Promise<void>;
}) {
  const {
    backend,
    plain,
    api,
    chatKey,
    turns,
    busy,
    error,
    draft,
    draftParts,
    selection,
    persist,
    send,
    edit,
  } = options.session;
  // MCP servers shown in the parameters island; read when it opens, as that starts a probe process.
  const { mcp, load: loadMcpServers } = useMcpServers(() => backend, options.props.projectId);
  const loadMcp = () => (plain.value ? loadMcpServers() : Promise.resolve());
  const { pendingForm, answerFormFor, submitComposerForm, submitTurnForm } = useAnswerForm({
    turns,
    busy,
    draft,
    draftParts,
    selection,
    send,
    edit,
    projectId: options.props.projectId,
    persist,
  });
  async function runWorkflowPreset(preset: AgentPresetView, formData?: unknown) {
    if (!preset.workflowId) return;
    error.value = "";
    try {
      const result = await executeWorkflowPreset(preset, options.props.projectId, formData);
      await api.executeCommand(
        result.kind === "canvas" ? "ide.canvas.open" : "ide.workflow.run.open",
        result.kind === "canvas"
          ? { canvasId: result.id, title: result.title }
          : { runId: result.id, title: result.title },
      );
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : "Не удалось запустить workflow";
    }
  }
  /** The form the composer shows: a starter preset wins over the last answer's form. */
  const {
    form: composerForm,
    open: openPresetForm,
    close: closePresetForm,
    submit: submitComposerPreset,
  } = useStartPreset({
    turns,
    chat: () => chatKey,
    pendingForm,
    send,
    runWorkflow: runWorkflowPreset,
    submitAnswerForm: submitComposerForm,
    toBottom: options.toBottom,
  });
  const {
    progress: doctorProgress,
    reportFor: answerDoctorReport,
    retry: retryAnswerDoctor,
  } = useAnswerDoctor({
    turns,
    busy,
    selection,
    persist,
    projectId: options.props.projectId,
  });
  function retryDoctor(id: string) {
    const turn = turns.value.find((item) => item.id === id);
    if (turn) void retryAnswerDoctor(turn);
  }
  // A file chip opens its file in the editor; an image chip opens the picture in the chat viewer.
  const { open: openChip, image: chipPreview } = useChipActions(
    options.props.projectId,
    api,
    (message) => {
      error.value = message;
    },
  );
  const { copied, copyError, copyMessage } = useChatCopy();
  function dismissError() {
    error.value = "";
    copyError.value = "";
  }
  const bannerError = computed(() => bannerErrorOf(error.value, copyError.value, turns.value));
  return {
    mcp,
    loadMcp,
    pendingForm,
    answerFormFor,
    submitComposerForm,
    submitTurnForm,
    runWorkflowPreset,
    composerForm,
    openPresetForm,
    closePresetForm,
    submitComposerPreset,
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
