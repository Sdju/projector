import {
  computed,
  onBeforeUnmount,
  provide,
  ref,
  shallowRef,
  type ComputedRef,
  type Ref,
} from "vue";
import { provideWidgetChat, widgetReplyKey } from "../../widget-runtime/index.ts";
import { workspaceRequest } from "../../workspace-api/index.ts";
import {
  provideChatContext,
  type ChatComposerHandle,
  type ChatControlsHandle,
} from "../../chat/index.ts";
import { registerChat } from "../../agent-core/index.ts";
import { downloadChat as saveChatMarkdown } from "../lib/export.ts";
import { createChatController } from "./chat-controller.ts";
import type { AgentChatProps, useAgentChatSession } from "./chat-session.ts";
import type { useChatFeatures } from "./chat-features.ts";
import type { useChatComposer } from "./chat-composer.ts";
import type { useChatInteractions } from "./chat-interactions.ts";
import { useChatInputActions } from "./use-chat-input-actions.ts";
import { useChatQuotaResume } from "./use-quota-resume.ts";

export interface AgentChatComposerElement extends ChatComposerHandle {
  focus(): void;
  acceptsDrag(data: DataTransfer | null): boolean;
  dropData(data: DataTransfer): boolean;
  beginDrag(): void;
  endDrag(): void;
}

interface ChatViewBindingsOptions {
  props: AgentChatProps;
  session: ReturnType<typeof useAgentChatSession>;
  features: ReturnType<typeof useChatFeatures>;
  interactions: ReturnType<typeof useChatInteractions>;
  composer: Ref<AgentChatComposerElement | undefined>;
  controls: Ref<ChatControlsHandle | undefined>;
  root: ComputedRef<HTMLElement | undefined>;
  toBottom: () => Promise<void>;
  away: Ref<boolean>;
  closePresetForm: () => void;
  composerForm: ReturnType<typeof useChatComposer>["composerForm"];
}

/** Подключает чат к приложению: контроллер команд, провайдеры виджетов, ввод и повтор квоты. */
export function useAgentChatViewBindings(options: ChatViewBindingsOptions) {
  const { props, session, features, interactions } = options;

  const projectRoot = ref("");
  void workspaceRequest(props.projectId, "root")
    .then((data) => (projectRoot.value = data.root))
    .catch(() => {});

  const activeSession = computed(
    () => session.turns.value.findLast((turn) => turn.role === "assistant")?.session?.id,
  );
  const editableSessions = computed(
    () => !session.plain.value || !!session.capabilities.value.editSessions,
  );
  const deletableSessions = computed(
    () => !session.plain.value || !!session.capabilities.value.deleteSessions,
  );

  async function openHistory() {
    await Promise.all([
      session.agentUnavailable.value ? undefined : session.loadSessions(),
      session.loadRecent(),
    ]);
  }
  /** Шапка задачи, вместо которой чат показывает свои инструменты: отдельной полосы над ней нет. */
  const taskHead = shallowRef<HTMLElement>();
  const setTaskHead = (el: unknown) => (taskHead.value = (el as HTMLElement | null) ?? undefined);

  const controller = createChatController({
    projectId: props.projectId,
    backend: session.backend,
    label: session.agentName.value,
    chat: session.agent,
    visible: () => !!options.root.value && options.root.value.getClientRects().length > 0,
    composer: () => options.composer.value,
    controls: () => options.controls.value,
    pendingForm: () => options.composerForm.value,
    fork: features.fork,
    compact: interactions.compact,
    rewindTo: interactions.rewindTo,
    lens: interactions.lens,
    side: features.side,
  });
  onBeforeUnmount(registerChat(controller));

  // Components in the answers write back into this chat; a busy agent queues the message.
  provide(widgetReplyKey, (text) => {
    void options.toBottom();
    void session.send(text);
  });
  provideWidgetChat({
    chatId: session.chatKey,
    agentId: session.backend,
    projectId: props.projectId,
  });
  provideChatContext(props.projectId, session.api);
  const { submit, continueTurn, suggest, newChat } = useChatInputActions({
    draft: session.draft,
    draftParts: session.draftParts,
    send: session.send,
    side: features.side,
    clear: session.clear,
    toBottom: options.toBottom,
    resetAway: () => (options.away.value = false),
    focus: () => options.composer.value?.focus(),
    closeForm: options.closePresetForm,
  });
  const quotaResume = useChatQuotaResume(
    session.chatKey,
    session.turns,
    session.busy,
    continueTurn,
    (message) => {
      session.error.value = message;
    },
  );
  onBeforeUnmount(() => session.release());
  function downloadChat() {
    saveChatMarkdown(session.turns.value, session.agentName.value, session.backend);
  }

  return {
    activeSession,
    editableSessions,
    deletableSessions,
    projectRoot,
    openHistory,
    taskHead,
    setTaskHead,
    controller,
    submit,
    continueTurn,
    suggest,
    newChat,
    quotaResume,
    downloadChat,
  };
}
