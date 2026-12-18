import { useMcpServers } from "../modules/panels/index.ts";
import { useStartPreset } from "./start-preset.ts";
import { useChatAnswers } from "../../chat/index.ts";
import { executeWorkflowPreset } from "../../agent-presets/index.ts";
import type { useAgentChatSession, AgentChatProps } from "./chat-session.ts";
import type { AgentPresetView } from "@ai-projector/core/modules/agent-preset/index.ts";

/** Everything the composer slot and answer-side panels need: forms, presets, doctor and chips. */
export function useChatComposer(options: {
  props: AgentChatProps;
  session: ReturnType<typeof useAgentChatSession>;
  toBottom: () => Promise<void>;
}) {
  const { backend, plain, api, chatKey, turns, error, send } = options.session;
  const answers = useChatAnswers({ ...options.session, projectId: options.props.projectId });
  // MCP servers shown in the parameters island; read when it opens, as that starts a probe process.
  const { mcp, load: loadMcpServers } = useMcpServers(() => backend, options.props.projectId);
  const loadMcp = () => (plain.value ? loadMcpServers() : Promise.resolve());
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
    pendingForm: answers.pendingForm,
    send,
    runWorkflow: runWorkflowPreset,
    submitAnswerForm: answers.submitComposerForm,
    toBottom: options.toBottom,
  });
  return {
    ...answers,
    mcp,
    loadMcp,
    runWorkflowPreset,
    composerForm,
    openPresetForm,
    closePresetForm,
    submitComposerPreset,
  };
}
